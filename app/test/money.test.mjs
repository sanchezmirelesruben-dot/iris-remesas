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
