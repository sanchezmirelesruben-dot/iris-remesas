import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLocalChain } from '../scripts/ganache.mjs';
import { connect, setupDemo, send, getTransfer, getCashier, cashierTick, autoReleaseTick, autoReleaseAt, canAutoRelease, AUTO_RELEASE_SECONDS, Remesa, parseUnits, DEMO } from '../src/chain.js';

let server, c;
const skip = async (seconds) => {
  await c.pub.request({ method: 'evm_increaseTime', params: [seconds] });
  await c.pub.request({ method: 'evm_mine', params: [] });
};

before(async () => {
  let cfg;
  ({ server, cfg } = await startLocalChain(8556));
  c = connect(cfg);
  await setupDemo(c, () => {});
});

after(() => server.close());

test('AUTO_RELEASE_SECONDS matches the contract', async () => {
  const onChain = await c.pub.readContract({ address: c.cfg.remesa, abi: Remesa.abi, functionName: 'AUTO_RELEASE' });
  assert.equal(onChain, AUTO_RELEASE_SECONDS);
});

test('canAutoRelease: only Paid transfers, only after 24 h', () => {
  const paid = { statusName: 'Paid', paidAt: 1000n };
  assert.equal(autoReleaseAt(paid), 1000n + AUTO_RELEASE_SECONDS);
  assert.equal(canAutoRelease(paid, 1000n + AUTO_RELEASE_SECONDS - 1n), false);
  assert.equal(canAutoRelease(paid, 1000n + AUTO_RELEASE_SECONDS), true);
  for (const statusName of ['Assigned', 'Confirmed', 'Disputed', 'Expired']) {
    assert.equal(autoReleaseAt({ statusName, paidAt: 1000n }), null);
    assert.equal(canAutoRelease({ statusName, paidAt: 1000n }, 10n ** 12n), false);
  }
});

test('autoReleaseTick waits 24 h, then releases the collateral to the MX cashier; disputes stay frozen', async () => {
  const usd = (v) => parseUnits(v, 18);
  for (let i = 0; i < 2; i++) {
    await send(c, 'abuelita', 'remesa', 'reserve', [DEMO.nieta.nickname, usd('100')]);
    await cashierTick(c, () => {}); // Zelle confirmed -> Assigned
    await cashierTick(c, () => {}); // SPEI -> Paid
  }
  assert.equal((await getTransfer(c, 1n)).statusName, 'Paid');
  await send(c, 'nieta', 'remesa', 'dispute', [2n]);

  const before = await getCashier(c, c.addr.cajeroMX);
  await autoReleaseTick(c, () => {});
  assert.equal((await getTransfer(c, 1n)).statusName, 'Paid', 'too early: nothing happens');

  await skip(Number(AUTO_RELEASE_SECONDS));
  const logs = [];
  await autoReleaseTick(c, (l) => logs.push(l));
  const t1 = await getTransfer(c, 1n);
  assert.equal(t1.statusName, 'Confirmed');
  assert.equal((await getTransfer(c, 2n)).statusName, 'Disputed');
  const after = await getCashier(c, c.addr.cajeroMX);
  assert.equal(after.collateral, before.collateral + t1.usdtAmount);
  assert.equal(after.locked, before.locked - t1.usdtAmount);
  assert.equal(logs.length, 1);

  await autoReleaseTick(c, (l) => logs.push(l)); // already released: nothing more to do
  assert.equal(logs.length, 1);
});
