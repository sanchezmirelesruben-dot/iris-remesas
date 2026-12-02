import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanAmount, showAmount, fmtUSD, fmtMXN, fmtFx, marginBps, fmtPct, parseUnits } from '../src/chain.js';

test('cleanAmount keeps a plain amount with at most 2 decimals', () => {
  const cases = {
    '100': '100',
    '1,000': '1000',
    '1,000.509': '1000.50',
    '00012': '12',
    '0': '0',
    '0.5': '0.5',
    '.5': '0.5',
    '1.2.3': '1.23',
    '12.': '12.',
    '$ 250 USD': '250',
    'abc': '',
    '': '',
    '123456789': '1234567',
  };
  for (const [typed, clean] of Object.entries(cases)) assert.equal(cleanAmount(typed), clean, typed);
});

test('showAmount adds thousands separators and keeps what is being typed', () => {
  assert.equal(showAmount('100'), '100');
  assert.equal(showAmount('1000'), '1,000');
  assert.equal(showAmount('1234567.5'), '1,234,567.5');
  assert.equal(showAmount('12.'), '12.');
  assert.equal(showAmount(''), '');
  // Typing over the formatted text round-trips to the same clean amount.
  for (const a of ['1000', '25000.75', '0.5']) assert.equal(cleanAmount(showAmount(a)), a);
});

test('every amount carries its currency, and rates show 2 decimals rounded', () => {
  assert.equal(fmtUSD(parseUnits('100', 18)), '$100.00 USD');
  assert.equal(fmtMXN(parseUnits('1945.68', 18)), '$1,945.68 MXN');
  assert.equal(fmtFx(19_456_800n), '19.46');
  assert.equal(fmtFx(19_653_300n), '19.65');
});

test('marginBps measures how far the cashier rate is below Banxico', () => {
  assert.equal(marginBps(19_456_800n, 19_653_300n), 99); // the bot keeps a 1% margin, rounded down
  assert.equal(fmtPct(99), '0.99%');
  assert.equal(marginBps(20_000_000n, 19_653_300n), 0); // better than the reference: no margin
  assert.equal(marginBps(19_000_000n, 0n), 0);
});

test('saving against a traditional remittance (5–7%) after the cashiers\' margin, never negative', async () => {
  const { savingVsTraditional } = await import('../src/chain.js');
  const usd = (v) => parseUnits(v, 18);
  assert.deepEqual(savingVsTraditional(usd('100'), 149), [usd('3.51'), usd('5.51')]);
  assert.deepEqual(savingVsTraditional(usd('100'), 0), [usd('5'), usd('7')]);
  assert.deepEqual(savingVsTraditional(usd('100'), 600), [0n, usd('1')]);
  assert.deepEqual(savingVsTraditional(usd('100'), 900), [0n, 0n]);
});

test('transfer timing: when the current step started and how elapsed time reads', async () => {
  const { stepStartedAt, fmtElapsed, PAY_TTL_SECONDS } = await import('../src/chain.js');
  assert.equal(stepStartedAt({ statusName: 'Reserved', createdAt: 1000n, deadline: 1900n }), 1000);
  assert.equal(stepStartedAt({ statusName: 'Assigned', createdAt: 1000n, deadline: 2000n + BigInt(PAY_TTL_SECONDS) }), 2000);
  assert.equal(stepStartedAt({ statusName: 'Paid', createdAt: 1000n, deadline: 0n }), null);
  assert.equal(fmtElapsed(5), '0:05');
  assert.equal(fmtElapsed(75), '1:15');
  assert.equal(fmtElapsed(3725), '1:02:05');
  assert.equal(fmtElapsed(-3), '0:00');
});

test('traditionalMXN: what 5–7% leaves of the amount at the reference', async () => {
  const { traditionalMXN } = await import('../src/chain.js');
  // 100 USD at 20.00 = 2,000 MXN; minus 5% = 1,900; minus 7% = 1,860.
  assert.deepEqual(traditionalMXN(parseUnits('100', 18), 20_000_000n), [parseUnits('1900', 18), parseUnits('1860', 18)]);
});
