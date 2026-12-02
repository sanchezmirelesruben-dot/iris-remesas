import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlySummary } from '../src/summary.js';
import { parseUnits, RATE_SCALE } from '../src/chain.js';

const usd = (n) => parseUnits(String(n), 18);
const at = (y, m, d) => BigInt(Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000));
const ME = '0xme';
const tx = (o) => ({ statusName: 'Confirmed', amountUSD: 0n, amountMXN: 0n, ...o });

test('monthlySummary: sends, receipts and both directions land in their month; expired ones do not count', () => {
  const ref = 20_000_000n;
  const rows = [
    tx({ sender: ME, recipient: '0xa', amountUSD: usd(100), amountMXN: (usd(100) * 19_800_000n) / RATE_SCALE, createdAt: at(2026, 12, 1) }), // 1% margin
    tx({ sender: ME, recipient: '0xa', amountUSD: usd(50), statusName: 'Expired', createdAt: at(2026, 12, 2) }),
    tx({ sender: '0xb', recipient: ME, amountMXN: usd(1000), createdAt: at(2026, 11, 5) }),
    tx({ dir: 'mx2us', sender: ME, recipient: '0xa', amountMXN: usd(2000), amountUSD: usd(100), createdAt: at(2026, 12, 3) }),
    tx({ dir: 'mx2us', sender: '0xa', recipient: ME, amountMXN: usd(500), amountUSD: usd(25), createdAt: at(2026, 10, 3) }),
    tx({ sender: ME, recipient: '0xa', amountUSD: usd(10), createdAt: at(2026, 1, 1) }), // older than 6 months
  ];
  const s = monthlySummary(rows, ME, { referenceRate: ref, maxSpreadBps: 150n, now: new Date(2026, 11, 15) });
  assert.deepEqual(s.map((m) => m.label), ['jul', 'ago', 'sept', 'oct', 'nov', 'dic']);
  const dec = s.at(-1);
  assert.equal(dec.sentUSD, usd(100));
  assert.equal(dec.invSentMXN, usd(2000));
  assert.equal(dec.count, 2);
  assert.deepEqual(dec.saving, [usd(4), usd(6)]); // 100 USD: 5% - 1% and 7% - 1%
  assert.equal(s.at(-2).gotMXN, usd(1000));
  assert.equal(s.at(-3).invGotUSD, usd(25));
  assert.equal(s.reduce((a, m) => a + m.count, 0), 4);
});
