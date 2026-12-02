import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTransparency, parseUnits, RATE_SCALE } from '../src/chain.js';

const usd = (n) => parseUnits(String(n), 18);
const tx = (statusName, amountUSD, rate, createdAt = 1000n, paidAt = 0n) => ({
  statusName,
  amountUSD: usd(amountUSD),
  amountMXN: (usd(amountUSD) * rate) / RATE_SCALE,
  createdAt,
  paidAt,
});
const cashier = (kind, collateral, locked, rate, ok = 0, fail = 0, active = true) => ({
  kind,
  registered: true,
  approved: true,
  active,
  collateral: usd(collateral),
  locked: usd(locked),
  rate,
  successCount: ok,
  failCount: fail,
});

test('summarizeTransparency adds up only what was delivered, and its saving against 5–7%', () => {
  const ref = 20_000_000n; // 20.00 MXN per USD
  const s = summarizeTransparency({
    transfers: [
      tx('Confirmed', 100, 19_800_000n, 1000n, 1030n), // 1% margin
      tx('Paid', 200, 19_800_000n, 2000n, 2090n),
      tx('Assigned', 50, 19_800_000n),
      tx('Expired', 70, 19_800_000n),
      tx('Disputed', 10, 19_800_000n, 3000n, 3010n),
    ],
    cashiers: [cashier(0, 5000, 100, 995_000n, 3, 0), cashier(1, 4000, 50, 19_800_000n, 2, 1), cashier(1, 9999, 0, 19_900_000n, 0, 0, false)],
    referenceRate: ref,
    maxSpreadBps: 150n,
    nextId: 5n,
  });
  assert.equal(s.completed, 2);
  assert.equal(s.usd, usd(300));
  assert.equal(s.mxn, usd(300 * 19.8));
  // 300 USD at 1% margin: 5% -> 4% saved = 12 USD; 7% -> 6% saved = 18 USD.
  assert.deepEqual(s.saving, [usd(12), usd(18)]);
  assert.equal(s.inProgress, 1);
  assert.equal(s.expired, 1);
  assert.equal(s.disputed, 1);
  assert.equal(s.medianSeconds, 90); // [30, 90] -> the upper middle
  assert.equal(s.us.count, 1);
  assert.equal(s.mx.count, 1); // the inactive one is not counted
  assert.equal(s.mx.collateral, usd(4000));
  assert.equal(s.success, 5);
  assert.equal(s.fail, 1);
  assert.equal(s.floorRate, 19_700_000n); // 20.00 - 1.5%
});

test('summarizeTransparency with no transfers yet', () => {
  const s = summarizeTransparency({ transfers: [], cashiers: [], referenceRate: 18_000_000n, maxSpreadBps: 150n, nextId: 0n });
  assert.equal(s.completed, 0);
  assert.equal(s.usd, 0n);
  assert.equal(s.medianSeconds, null);
  assert.deepEqual(s.saving, [0n, 0n]);
});

test('an old transfer at an old, lower rate counts at most the contract margin', () => {
  // Sent at 16.75 when the reference was lower; today it is 19.65. The contract capped the margin at 1.5% then.
  const s = summarizeTransparency({
    transfers: [tx('Confirmed', 200, 16_750_000n, 1000n, 1047n)],
    cashiers: [],
    referenceRate: 19_650_000n,
    maxSpreadBps: 150n,
    nextId: 1n,
  });
  // 200 USD: 5% - 1.5% = 7 USD; 7% - 1.5% = 11 USD.
  assert.deepEqual(s.saving, [usd(7), usd(11)]);
});
