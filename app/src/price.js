// Price bot logic: reads Banco de México's FIX (pesos per dollar) and keeps the contract's reference rate and the
// demo MX cashier's quote in line with it. Pure parts (parse, plan) are tested offline; scripts/precio.mjs runs it.
//
// Banxico SIE API (https://www.banxico.org.mx/SieAPIRest/service/v1/, read 2026-11-27):
// series SF43718 = "Pesos por Dólar. FIX"; latest value at /series/SF43718/datos/oportuno; token in the "Bmx-Token"
// header; response bmx.series[0].datos[0] = { fecha: "dd/MM/yyyy", dato: "17.2345" }, "N/E" when there is no value.
// Limits: 80 queries per minute, 40,000 per day per token. The FIX is published once per business day (~12:00 CDMX).
import { RATE_SCALE, Remesa, getCashier, getInverseCashier, inverseMxRate, send } from './chain.js';

export const FIX_SERIES = 'SF43718';
export const FIX_URL = `https://www.banxico.org.mx/SieAPIRest/service/v1/series/${FIX_SERIES}/datos/oportuno`;

// Sanity limits: a FIX outside this band, or a jump bigger than MAX_JUMP_BPS from the current reference,
// is treated as bad data and nothing is sent (better a stale price than a wrong one).
export const MIN_FIX = 5n * RATE_SCALE;
export const MAX_FIX = 50n * RATE_SCALE;
export const MAX_JUMP_BPS = 1000n; // 10 %

/// "17.2345" -> 17234500n (RATE_SCALE = 1e6), exact (no floats). Null if it is not a plain positive decimal.
export function toRate(text) {
  const m = /^\s*(\d+)(?:\.(\d+))?\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  const frac = (m[2] ?? '').padEnd(6, '0').slice(0, 6);
  const rate = BigInt(m[1]) * RATE_SCALE + BigInt(frac);
  return rate > 0n ? rate : null;
}

/// Banxico JSON -> { rate, date, text }. Throws FixUnavailable when the value is missing ("N/E") or malformed.
export function parseFix(json) {
  const serie = json?.bmx?.series?.find((s) => s.idSerie === FIX_SERIES) ?? json?.bmx?.series?.[0];
  const last = serie?.datos?.at(-1);
  const rate = toRate(last?.dato);
  if (!rate) throw new Error('FixUnavailable');
  return { rate, date: last.fecha, text: last.dato.trim() };
}

/// Latest FIX from Banxico. The token is the user's own (free at /SieAPIRest/service/v1/token), never stored here.
export async function fetchFix(token, { fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  if (!token) throw new Error('NoBanxicoToken');
  const res = await fetchImpl(FIX_URL, {
    headers: { 'Bmx-Token': token, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error?.mensaje ? `Banxico: ${json.error.mensaje}` : `Banxico HTTP ${res.status}`);
  return parseFix(json);
}

/// What to send so the reference follows the FIX and the MX cashier keeps the same margin below it.
/// Order matters: the contract only matches a cashier whose rate is >= reference * (1 - maxSpread), so when the
/// price goes up the quote is raised first, and when it goes down the reference is lowered first. That way the
/// cashier never falls out of the allowed band between the two transactions.
/// Returns { skip } with a reason, or { newRef, newMxRate, marginBps, steps: [['ref'|'quote', value], ...] }.
export function planUpdate({ currentRef, newRef, mxRate, maxSpreadBps, allowJump = false }) {
  if (newRef < MIN_FIX || newRef > MAX_FIX) return { skip: 'SuspiciousFix' };
  // allowJump: first sync after a long time (e.g. the demo started at 17.00); the 5-50 band still applies.
  const jump = newRef > currentRef ? newRef - currentRef : currentRef - newRef;
  if (!allowJump && jump * 10_000n > currentRef * MAX_JUMP_BPS) return { skip: 'SuspiciousFix' };

  // Keep the cashier's current margin under the reference, but always inside the allowed spread.
  let marginBps = mxRate >= currentRef ? 0n : ((currentRef - mxRate) * 10_000n) / currentRef;
  const maxMargin = maxSpreadBps > 10n ? maxSpreadBps - 10n : 0n;
  if (marginBps > maxMargin) marginBps = maxMargin;
  const newMxRate = (newRef * (10_000n - marginBps)) / 10_000n;

  const steps = [];
  const refStep = newRef !== currentRef ? ['ref', newRef] : null;
  const quoteStep = newMxRate !== mxRate ? ['quote', newMxRate] : null;
  if (newMxRate >= mxRate) steps.push(quoteStep, refStep);
  else steps.push(refStep, quoteStep);
  const real = steps.filter(Boolean);
  if (!real.length) return { skip: 'AlreadyUpToDate', newRef, newMxRate, marginBps };
  return { newRef, newMxRate, marginBps, steps: real };
}

/// Reads the contract, plans and sends. The reporter (abuelita in the demo) signs the reference; the MX cashier
/// signs its own quote (setQuote keeps its max amount). dryRun only reports the plan.
export async function applyFix(c, fix, { dryRun = false, allowJump = false, log = console.log } = {}) {
  const [currentRef, maxSpreadBps] = await Promise.all([readRemesa(c, 'referenceRate'), readRemesa(c, 'maxSpreadBps')]);
  const mx = await getCashier(c, c.addr.cajeroMX);
  if (!mx.registered) throw new Error('El cajero MX de la demo no está registrado: corre "Preparar demo" primero.');
  const plan = planUpdate({ currentRef, newRef: fix.rate, mxRate: mx.rate, maxSpreadBps, allowJump });
  if (plan.skip) return { ...plan, currentRef, mxRate: mx.rate };
  for (const [kind, value] of plan.steps) {
    if (kind === 'ref') {
      log(`${dryRun ? '[prueba] ' : ''}Referencia: ${fmt(currentRef)} -> ${fmt(value)} MXN/USD`);
      if (!dryRun) await send(c, 'abuelita', 'remesa', 'setReferenceRate', [value]);
    } else {
      log(`${dryRun ? '[prueba] ' : ''}Cajero MX: ${fmt(mx.rate)} -> ${fmt(value)} MXN/USD (margen ${Number(plan.marginBps) / 100}%)`);
      if (!dryRun) await send(c, 'cajeroMX', 'remesa', 'setQuote', [value, mx.maxAmount]);
    }
  }
  // MX -> US: the same MX cashier sells digital USD a fixed margin above the new reference (RemesaInversa).
  if (c.cfg.inversa && plan.steps.some(([kind]) => kind === 'ref')) {
    const inv = await getInverseCashier(c, c.addr.cajeroMX).catch(() => null);
    if (inv?.registered) {
      const rate = inverseMxRate(fix.rate);
      log(`${dryRun ? '[prueba] ' : ''}Cajero MX (MX→US): ${fmt(inv.rate)} -> ${fmt(rate)} MXN/USD`);
      if (!dryRun) await send(c, 'cajeroMX', 'inversa', 'setQuote', [rate, inv.maxAmount]);
    }
  }
  return { ...plan, currentRef, mxRate: mx.rate };
}

const fmt = (v) => (Number(v) / Number(RATE_SCALE)).toFixed(4);

const readRemesa = (c, functionName) => c.pub.readContract({ address: c.cfg.remesa, abi: Remesa.abi, functionName });
