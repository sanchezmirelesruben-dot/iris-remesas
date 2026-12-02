import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLocalChain } from '../scripts/ganache.mjs';
import { connect, setupDemo, send, getTransfer, getCashier, cashierTick, setCashierMax, quote, parseUnits, DEMO } from '../src/chain.js';

let server, c;

before(async () => {
  let cfg;
  ({ server, cfg } = await startLocalChain(8547));
  c = connect(cfg);
  await setupDemo(c, () => {});
});

after(() => server.close());

test('cashierTick moves a reservation to Assigned, then to Paid, then does nothing', async () => {
  await send(c, 'abuelita', 'remesa', 'reserve', [DEMO.nieta.nickname, parseUnits('100', 18)]);
  await cashierTick(c, () => {});
  assert.equal((await getTransfer(c, 1n)).statusName, 'Assigned');
  await cashierTick(c, () => {});
  const paid = await getTransfer(c, 1n);
  assert.equal(paid.statusName, 'Paid');
  assert.match(paid.folio, /^SIM\d{20}$/);
  await cashierTick(c, () => {});
  assert.equal((await getTransfer(c, 1n)).statusName, 'Paid');
});

test('setCashierMax raises the max per transfer, topping up collateral when it falls short', async () => {
  const usd = (v) => parseUnits(v, 18);
  assert.equal((await quote(c, usd('3000'))).amountMXN, 0n); // above the demo max: no cashier
  for (const role of ['cajeroUS', 'cajeroMX']) {
    const before = await getCashier(c, c.addr[role]);
    await setCashierMax(c, role, usd('8000'), () => {});
    const after = await getCashier(c, c.addr[role]);
    assert.equal(after.maxAmount, usd('8000'));
    assert.equal(after.collateral, usd('8000') > before.collateral ? usd('8000') : before.collateral);
  }
  assert.ok((await quote(c, usd('3000'))).amountMXN > 0n);
});

test('a device without the cashier keys (a phone) still sees today\'s rate and max from the contract', async () => {
  const { generatePrivateKey } = await import('viem/accounts');
  const { readState, marketRate, marketMax } = await import('../src/chain.js');
  const phone = connect({ ...c.cfg, keys: { ...c.cfg.keys, cajeroUS: generatePrivateKey(), cajeroMX: generatePrivateKey() } });
  const s = await readState(phone);
  assert.equal(s.us.rate, 0n); // its "demo cashiers" are empty accounts…
  const real = await readState(c);
  assert.equal(marketRate(s.market), (real.us.rate * real.mx.rate) / 1_000_000n); // …but the market is the real one
  assert.ok(marketMax(s.market) > 0n);
  assert.equal(s.market.byAddress[c.addr.cajeroUS].bankInfo, real.us.bankInfo);
});
