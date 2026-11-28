import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLocalChain } from '../scripts/ganache.mjs';
import { connect, setupDemo, quote, getCashier, parseUnits, RATE_SCALE } from '../src/chain.js';
import { toRate, parseFix, fetchFix, planUpdate, applyFix, FIX_URL } from '../src/price.js';

// Same shape as Banxico's SIE answer for /series/SF43718/datos/oportuno.
const banxico = (dato, fecha = '27/11/2026') => ({
  bmx: { series: [{ idSerie: 'SF43718', titulo: 'Tipo de cambio Pesos por dólar E.U.A. ... (FIX)', datos: [{ fecha, dato }] }] },
});

test('toRate converts the FIX text exactly (6 decimals, no floats)', () => {
  assert.equal(toRate('17.2345'), 17_234_500n);
  assert.equal(toRate('18'), 18_000_000n);
  assert.equal(toRate(' 19.1234567 '), 19_123_456n);
  for (const bad of ['N/E', '', '-17.2', '17,23', null, '0']) assert.equal(toRate(bad), null, String(bad));
});

test('parseFix reads Banxico JSON and rejects a missing value (N/E)', () => {
  assert.deepEqual(parseFix(banxico('17.2345')), { rate: 17_234_500n, date: '27/11/2026', text: '17.2345' });
  assert.throws(() => parseFix(banxico('N/E')), /FixUnavailable/);
  assert.throws(() => parseFix({ bmx: { series: [{ idSerie: 'SF43718' }] } }), /FixUnavailable/);
  assert.throws(() => parseFix(null), /FixUnavailable/);
});

test('fetchFix sends the token in the Bmx-Token header and reports Banxico errors in plain words', async () => {
  let seen;
  const ok = async (url, init) => ((seen = { url, init }), { ok: true, json: async () => banxico('18.0100') });
  assert.equal((await fetchFix('t0k3n', { fetchImpl: ok })).rate, 18_010_000n);
  assert.equal(seen.url, FIX_URL);
  assert.equal(seen.init.headers['Bmx-Token'], 't0k3n');
  const bad = async () => ({ ok: false, status: 400, json: async () => ({ error: { mensaje: 'Token inválido' } }) });
  await assert.rejects(fetchFix('x', { fetchImpl: bad }), /Banxico: Token inválido/);
  await assert.rejects(fetchFix('', { fetchImpl: ok }), /NoBanxicoToken/);
});

test('planUpdate keeps the cashier margin and orders the steps so the cashier never leaves the allowed band', () => {
  const base = { currentRef: 17_000_000n, mxRate: 16_830_000n, maxSpreadBps: 150n }; // 1% margin
  const up = planUpdate({ ...base, newRef: 18_000_000n });
  assert.equal(up.marginBps, 100n);
  assert.equal(up.newMxRate, 17_820_000n);
  assert.deepEqual(up.steps.map(([k]) => k), ['quote', 'ref'], 'price up: raise the quote first');
  const down = planUpdate({ ...base, newRef: 16_000_000n });
  assert.deepEqual(down.steps.map(([k]) => k), ['ref', 'quote'], 'price down: lower the reference first');
  assert.equal(planUpdate({ ...base, newRef: 17_000_000n }).skip, 'AlreadyUpToDate');
  assert.equal(planUpdate({ ...base, newRef: 25_000_000n }).skip, 'SuspiciousFix', 'jump > 10%');
  assert.equal(planUpdate({ ...base, newRef: 19_659_800n, allowJump: true }).newMxRate, 19_463_202n, '--forzar: first sync from 17.00');
  assert.equal(planUpdate({ ...base, newRef: 60_000_000n, allowJump: true }).skip, 'SuspiciousFix', 'the 5-50 band still applies');
  assert.equal(planUpdate({ ...base, currentRef: 4_000_000n, newRef: 4_100_000n }).skip, 'SuspiciousFix', 'below 5');
  // A margin wider than the allowed spread is clamped inside it.
  assert.equal(planUpdate({ ...base, mxRate: 16_000_000n, newRef: 17_100_000n }).marginBps, 140n);
});

let server, c;
before(async () => {
  let cfg;
  ({ server, cfg } = await startLocalChain(8550));
  c = connect(cfg);
  await setupDemo(c, () => {});
});
after(() => server.close());

test('applyFix on chain: the dollar goes up and down, and a transfer can still be quoted every time', async () => {
  const usd100 = parseUnits('100', 18);
  for (const fix of ['18.2500', '17.1000', '17.1000']) {
    const r = await applyFix(c, { rate: toRate(fix), date: 'test', text: fix }, { log: () => {} });
    const ref = await c.pub.readContract({ address: c.cfg.remesa, abi: (await import('../src/chain.js')).Remesa.abi, functionName: 'referenceRate' });
    assert.equal(ref, toRate(fix));
    const mx = await getCashier(c, c.addr.cajeroMX);
    assert.equal(mx.rate, (toRate(fix) * 9_900n) / 10_000n, 'cashier keeps its 1% margin');
    const q = await quote(c, usd100);
    assert.ok(q.amountMXN > 0n, `a cashier is still found at FIX ${fix}`);
    if (fix === '17.1000' && r.skip) assert.equal(r.skip, 'AlreadyUpToDate');
  }
  // dryRun changes nothing.
  await applyFix(c, { rate: toRate('17.5'), date: 'test', text: '17.5' }, { dryRun: true, log: () => {} });
  assert.equal((await getCashier(c, c.addr.cajeroMX)).rate, (toRate('17.1') * 9_900n) / 10_000n);
  void RATE_SCALE;
});
