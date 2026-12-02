// Price bot: keeps the contract's reference rate and the demo MX cashier's quote following Banxico's FIX.
//
//   pnpm precio            -> checks every hour; sends transactions only when the FIX changed (about once per business day)
//   pnpm precio --once     -> one check and exit (for the Windows Task Scheduler)
//   pnpm precio --dry-run  -> shows what it would change, sends nothing
//   pnpm precio --local    -> against the local demo chain (public/local.json) instead of the testnet
//   pnpm precio --fix 18.25 -> uses this value instead of asking Banxico (to try it without a token)
//   pnpm precio --forzar   -> accepts a jump bigger than 10% (first sync, e.g. from the demo's 17.00)
//
// Secrets stay on this computer and out of git:
//   .env.precio     BANXICO_TOKEN=<your token from https://www.banxico.org.mx/SieAPIRest/service/v1/token>
//   .demo-keys.json the text from ⚙ → Preparar la demo → "Exportar cuentas de demo" (testnet only)
// It never deploys or creates accounts: it only updates prices on the contract in public/testnet.json.
import fs from 'node:fs';
import { connect, errorText, Remesa, TESTNET } from '../src/chain.js';
import { applyFix, fetchFix, toRate } from '../src/price.js';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const fixArg = args.includes('--fix') ? args[args.indexOf('--fix') + 1] : null;
const once = has('--once') || has('--dry-run') || !!fixArg;
const dryRun = has('--dry-run');
const allowJump = has('--forzar'); // accept a jump bigger than 10% (first sync); 5-50 MXN still enforced
const HOUR = 60 * 60 * 1000;

const readJson = (rel) => {
  const url = new URL(rel, import.meta.url);
  if (!fs.existsSync(url)) return null;
  try {
    return JSON.parse(fs.readFileSync(url, 'utf8'));
  } catch {
    return null; // empty or badly pasted: the caller explains what to put there
  }
};

function config() {
  if (has('--local')) {
    const local = readJson('../public/local.json');
    if (!local) throw new Error('No hay cadena local: arranca primero "pnpm demo".');
    return local;
  }
  const keys = readJson('../.demo-keys.json');
  if (!keys?.abuelita || !keys?.cajeroMX)
    throw new Error(
      'Falta app/.demo-keys.json. En la app: ⚙ → Preparar la demo → "Exportar cuentas de demo", copia el texto y guárdalo en ese archivo.',
    );
  const { usd, remesa, inversa } = readJson('../public/testnet.json') ?? {};
  return { ...TESTNET, usd, remesa, inversa, keys };
}

let c;
try {
  c = connect(config());
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const where = has('--local') ? 'cadena local' : 'Polkadot Hub TestNet';

// Safety: only touch a contract whose reporter is our abuelita (otherwise the keys do not belong to it).
const reporter = await c.pub.readContract({ address: c.cfg.remesa, abi: Remesa.abi, functionName: 'reporter' });
if (reporter.toLowerCase() !== c.addr.abuelita.toLowerCase()) {
  console.error(`El reporter del contrato ${c.cfg.remesa} es ${reporter}, no la abuelita de estas llaves (${c.addr.abuelita}).`);
  console.error('Revisa que .demo-keys.json sea el que exportaste del navegador donde preparaste la demo. No se cambió nada.');
  process.exit(1);
}

const SKIP_ES = {
  AlreadyUpToDate: 'ya está al día',
  SuspiciousFix: 'el valor se ve raro (fuera de 5–50 o cambia más de 10%): no se envía nada. Si es la primera puesta al día, usa --forzar',
};

let lastFix = null;
async function tick() {
  const stamp = new Date().toLocaleString('es-MX');
  try {
    let fix;
    if (fixArg) {
      const rate = toRate(fixArg);
      if (!rate) throw new Error(`--fix ${fixArg} no es un número válido`);
      fix = { rate, date: 'manual', text: fixArg };
    } else {
      fix = await fetchFix(process.env.BANXICO_TOKEN);
    }
    const sameAsBefore = lastFix && lastFix.date === fix.date && lastFix.rate === fix.rate;
    lastFix = fix;
    if (sameAsBefore) return; // same FIX as the last check: nothing to do until Banxico publishes a new one
    console.log(`[${stamp}] FIX ${fix.text} (${fix.date}) · ${where}`);
    const r = await applyFix(c, fix, { dryRun, allowJump });
    if (r.skip) console.log(`  Sin cambios: ${SKIP_ES[r.skip] ?? r.skip}.`);
    else console.log(dryRun ? '  Prueba: no se envió nada.' : '  Listo ✓');
  } catch (e) {
    const msg = e.message === 'NoBanxicoToken' ? 'falta BANXICO_TOKEN (ponlo en app/.env.precio)' : e.message === 'FixUnavailable' ? 'Banxico no tiene dato del FIX ahora' : errorText(e);
    console.error(`[${stamp}] No se actualizó: ${msg}`);
    if (once) process.exitCode = 1;
  }
}

await tick();
if (!once) {
  console.log('Bot de precio activo: revisa el FIX cada hora. Ctrl+C para terminar.');
  setInterval(tick, HOUR);
}
