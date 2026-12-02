import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLocalChain } from '../scripts/ganache.mjs';
import {
  connect,
  setupDemo,
  send,
  cashierTick,
  autoReleaseTick,
  getInverseTransfer,
  getInverseCashier,
  quoteInverse,
  readInverse,
  bestInverse,
  inverseRate,
  errorText,
  AUTO_RELEASE_SECONDS,
  RATE_SCALE,
  DEMO,
  RemesaInversa,
  parseUnits,
} from '../src/chain.js';

let server, c;
const mxn = (v) => parseUnits(String(v), 18);
const inv = (functionName, args = []) => c.pub.readContract({ address: c.cfg.inversa, abi: RemesaInversa.abi, functionName, args });
const skip = async (seconds) => {
  await c.pub.request({ method: 'evm_increaseTime', params: [seconds] });
  await c.pub.request({ method: 'evm_mine', params: [] });
};
const fails = async (p, name) => {
  try {
    await p;
  } catch (e) {
    assert.equal(errorText(e), name);
    return;
  }
  assert.fail(`expected ${name}`);
};

before(async () => {
  let cfg;
  ({ server, cfg } = await startLocalChain(8558));
  c = connect(cfg);
  await setupDemo(c, () => {});
  // The sender in Mexico is "nieta" (@maria); the recipient in the US is "abuelita", who needs a username.
  await send(c, 'abuelita', 'remesa', 'setProfile', ['abuela', 'Abuela', '', '', '']);
});

after(() => server.close());

test('setupDemo registers both cashiers in RemesaInversa with collateral', async () => {
  const mx = await getInverseCashier(c, c.addr.cajeroMX);
  const us = await getInverseCashier(c, c.addr.cajeroUS);
  assert.equal(mx.kind, 1);
  assert.equal(us.kind, 0);
  assert.equal(mx.rate, (DEMO.referenceRate * 10_100n) / 10_000n); // 1% above the reference
  assert.equal(us.rate, DEMO.inv.usRate);
  assert.equal(mx.collateral, DEMO.mx.collateral);
  assert.equal(us.collateral, DEMO.mx.collateral);
});

test('MX -> US end to end: SPEI in, Zelle out, then the US cashier gets the digital dollars', async () => {
  const q = await quoteInverse(c, mxn(1717));
  assert.equal(q.mx, c.addr.cajeroMX);
  assert.equal(q.us, c.addr.cajeroUS);
  // 1717 MXN at 17.17 = 100 digital USD; at 0.995 = 99.5 USD by Zelle.
  assert.equal(q.usdtAmount, mxn(100));
  assert.equal(q.amountUSD, mxn(99.5));

  await send(c, 'nieta', 'inversa', 'reserve', ['abuela', mxn(1717)]);
  let t = await getInverseTransfer(c, 1n);
  assert.equal(t.statusName, 'Reserved');
  assert.equal(t.recipient, c.addr.abuelita);
  assert.equal((await getInverseCashier(c, c.addr.cajeroMX)).locked, mxn(100));

  await cashierTick(c, () => {}); // SPEI received -> Assigned to the US cashier
  t = await getInverseTransfer(c, 1n);
  assert.equal(t.statusName, 'Assigned');
  assert.equal(t.cashierUS, c.addr.cajeroUS);
  assert.equal(t.amountUSD, mxn(99.5));

  await cashierTick(c, () => {}); // Zelle paid
  t = await getInverseTransfer(c, 1n);
  assert.equal(t.statusName, 'Paid');
  assert.match(t.folio, /^ZSIM/);
  assert.equal(await inv('usdBalance', [c.addr.abuelita]), mxn(99.5));

  await fails(send(c, 'nieta', 'inversa', 'confirm', [1n]), 'NotAllowed'); // only the recipient confirms
  const before = await getInverseCashier(c, c.addr.cajeroUS);
  await send(c, 'abuelita', 'inversa', 'confirm', [1n]);
  const after = await getInverseCashier(c, c.addr.cajeroUS);
  assert.equal(after.collateral, before.collateral + mxn(100));
  assert.equal(after.locked, before.locked - mxn(100));
  assert.equal((await getInverseCashier(c, c.addr.cajeroMX)).collateral, DEMO.mx.collateral - mxn(100));

  const view = await readInverse(c, c.addr.nieta, { referenceRate: DEMO.referenceRate, maxSpreadBps: 150n });
  assert.equal(view.transfers.length, 1);
  assert.equal(view.transfers[0].dir, 'mx2us');
  // 17.17 MXN per digital USD / 0.995 USD per digital USD = 17.2563 MXN per USD received.
  assert.equal(view.rate, (17_170_000n * RATE_SCALE) / 995_000n);
});

test('a reservation nobody paid expires and frees the MX cashier collateral', async () => {
  await send(c, 'nieta', 'inversa', 'reserve', ['abuela', mxn(500)]);
  const id = await inv('nextId');
  await fails(send(c, 'nieta', 'inversa', 'expireReservation', [id]), 'TooEarly');
  await skip(16 * 60);
  await send(c, 'nieta', 'inversa', 'expireReservation', [id]);
  assert.equal((await getInverseTransfer(c, id)).statusName, 'Expired');
  assert.equal((await getInverseCashier(c, c.addr.cajeroMX)).locked, 0n);
});

test('an MX cashier asking more than reference + cap is never picked', async () => {
  await send(c, 'cajeroMX', 'inversa', 'setQuote', [(DEMO.referenceRate * 10_200n) / 10_000n, DEMO.mx.maxAmount]); // +2% > 1.5%
  await fails(send(c, 'nieta', 'inversa', 'reserve', ['abuela', mxn(500)]), 'NoCashierAvailable');
  await send(c, 'cajeroMX', 'inversa', 'setQuote', [(DEMO.referenceRate * 10_100n) / 10_000n, DEMO.mx.maxAmount]);
});

test('autoReleaseTick releases an unconfirmed MX -> US transfer to the US cashier after 24 h', async () => {
  await send(c, 'nieta', 'inversa', 'reserve', ['abuela', mxn(1717)]);
  const id = await inv('nextId');
  await cashierTick(c, () => {});
  await cashierTick(c, () => {});
  assert.equal((await getInverseTransfer(c, id)).statusName, 'Paid');
  await skip(Number(AUTO_RELEASE_SECONDS));
  await autoReleaseTick(c, () => {});
  assert.equal((await getInverseTransfer(c, id)).statusName, 'Confirmed');
});

test('bestInverse picks the cheapest MX and the best-paying US cashier within the cap', () => {
  const k = (kind, rate, extra = {}) => ({ kind, rate, approved: true, active: true, maxAmount: 1n, collateral: 1n, ...extra });
  const ref = 20_000_000n;
  const m = bestInverse(
    [k(1, 20_400_000n), k(1, 20_200_000n), k(1, 20_100_000n, { active: false }), k(1, 20_250_000n), k(0, 990_000n), k(0, 980_000n), k(0, 999_000n, { approved: false })],
    ref,
    150n,
  );
  assert.equal(m.mx.rate, 20_200_000n); // 20.40 is above 20.30 (ref + 1.5%); 20.10 is inactive
  assert.equal(m.us.rate, 990_000n);
  assert.equal(inverseRate(m), (20_200_000n * RATE_SCALE) / 990_000n);
  assert.equal(inverseRate({ mx: null, us: m.us }), 0n);
});

test('the history merges both directions, newest first, and keys tell them apart', async () => {
  const { getMovements, moveKey, getTicket, summarizeInverse } = await import('../src/chain.js');
  await send(c, 'abuelita', 'remesa', 'reserve', ['maria', mxn(10)]); // a US -> MX transfer to the same person
  const rows = await getMovements(c, c.addr.nieta, { limit: 50 });
  const inv = rows.filter((t) => t.dir === 'mx2us');
  assert.ok(inv.length >= 3, 'MX -> US transfers of the sender are in the history');
  assert.ok(rows.some((t) => t.dir !== 'mx2us'), 'US -> MX ones too');
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].createdAt >= rows[i].createdAt, 'newest first');
  assert.equal(moveKey(inv[0]), `i${inv[0].id}`);
  assert.equal(moveKey({ id: 7n }), '7');

  const ticket = await getTicket(c, 1n, { inverse: true });
  assert.deepEqual(ticket.steps.map((s) => s.label), ['Reservado', 'SPEI confirmado', 'Cajero EE. UU. asignado', 'Zelle enviado', 'Recibido']);

  const sum = summarizeInverse(inv);
  assert.equal(sum.completed, inv.filter((t) => ['Paid', 'Confirmed'].includes(t.statusName)).length);
  assert.equal(sum.usd, inv.filter((t) => ['Paid', 'Confirmed'].includes(t.statusName)).reduce((a, t) => a + t.amountUSD, 0n));
});
