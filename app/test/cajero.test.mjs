import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLocalChain } from '../scripts/ganache.mjs';
import { connect, setupDemo, send, getCashier, isApprovedCashier, setCashierMax, errorText, parseUnits } from '../src/chain.js';

let server, cfg, pks;
before(async () => {
  ({ server, cfg, pks } = await startLocalChain(8560));
  await setupDemo(connect(cfg), () => {});
});
after(() => server.close());

test('Modo cajero: a new account is approved, registers, deposits its collateral and starts serving', async () => {
  // The person's own account plays "cajeroUS" here, like the phone's Product account in Modo cajero.
  const admin = connect(cfg);
  const me = connect({ ...cfg, keys: { ...cfg.keys, cajeroUS: pks[6] } });
  const who = me.addr.cajeroUS;
  assert.equal(await isApprovedCashier(me, who), false);
  try {
    await send(me, 'cajeroUS', 'remesa', 'registerCashier', [1, 19_000_000n, parseUnits('300', 18), 'Banco · Ana']);
    assert.fail('registered without approval');
  } catch (e) {
    assert.equal(errorText(e), 'NotApproved');
  }

  await send(admin, 'abuelita', 'remesa', 'approveCashier', [who, true]); // what "pnpm aprobar" does
  assert.equal(await isApprovedCashier(me, who), true);

  const max = parseUnits('300', 18);
  const rate = 16_900_000n; // above the demo floor (17.00 - 1.5% = 16.745)
  await send(me, 'cajeroUS', 'remesa', 'registerCashier', [1, rate, max, 'Banco · Ana']);
  await setCashierMax(me, 'cajeroUS', max, () => {}); // mint + approve + deposit + setQuote
  const k = await getCashier(me, who);
  assert.equal(k.registered, true);
  assert.equal(k.kind, 1);
  assert.equal(k.collateral, max);
  assert.equal(k.rate, rate);

  // Best MX price now: a 100 USD transfer is assigned to the new cashier.
  await send(admin, 'abuelita', 'remesa', 'reserve', ['maria', parseUnits('100', 18)]);
  await send(admin, 'cajeroUS', 'remesa', 'createTransfer', [1n]);
  const t = await admin.pub.readContract({ address: cfg.remesa, abi: (await import('../src/chain.js')).Remesa.abi, functionName: 'transfers', args: [1n] });
  assert.equal(t[3], who, 'cashierMX is the new cashier');

  await send(me, 'cajeroUS', 'remesa', 'setActive', [false]);
  assert.equal((await getCashier(me, who)).active, false);
});
