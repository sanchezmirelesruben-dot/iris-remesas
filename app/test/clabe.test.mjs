import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clabeValid, clabeProblem, bankOf, cleanClabe, showClabe, DEMO } from '../src/chain.js';

// Builds a CLABE with a correct check digit from its first 17 digits (weights 3, 7, 1).
const withCheck = (d17) => {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (Number(d17[i]) * [3, 7, 1][i % 3]) % 10;
  return d17 + ((10 - (sum % 10)) % 10);
};

test('a CLABE is valid only with 18 digits, a real SPEI bank and a matching check digit', () => {
  assert.equal(clabeValid(DEMO.nieta.clabe), true); // the demo CLABE (BBVA)
  assert.equal(clabeProblem(DEMO.nieta.clabe), null);
  for (const d17 of ['00218000123456789', '63818000123456789', '72218000123456789', '72818000123456789', '16618000123456789'])
    assert.equal(clabeValid(withCheck(d17)), true, d17);
  // Right check digit, but no bank uses 032 or 999: a made-up CLABE.
  assert.equal(clabeProblem(withCheck('03218000011835971')), 'bank');
  assert.equal(clabeProblem(withCheck('99918000123456789')), 'bank');
  // Real bank, one digit changed: the check digit catches it.
  const good = DEMO.nieta.clabe;
  const typo = good.slice(0, 10) + ((Number(good[10]) + 1) % 10) + good.slice(11);
  assert.equal(clabeProblem(typo), 'check');
  // Swapped neighbours are caught too.
  assert.equal(clabeProblem(good.slice(0, 7) + good[8] + good[7] + good.slice(9)), 'check');
});

test('while typing: the bank is checked from the 3rd digit, length until 18', () => {
  assert.equal(clabeProblem(''), 'short');
  assert.equal(clabeProblem('01'), 'short');
  assert.equal(clabeProblem('012'), 'short');
  assert.equal(clabeProblem('999'), 'bank');
  assert.equal(clabeProblem('0121800012'), 'short');
});

test('bank names come from the Banxico SPEI list', () => {
  assert.equal(bankOf('012180001234567899'), 'BBVA');
  assert.equal(bankOf('638'), 'Nu México');
  assert.equal(bankOf('728'), 'Spin by OXXO');
  assert.equal(bankOf('166'), 'Banco del Bienestar');
  assert.equal(bankOf('699'), 'Fondeadora');
  assert.equal(bankOf('001'), null); // Banxico itself holds no people's accounts
  assert.equal(bankOf('999'), null);
});

test('pasting and showing a CLABE', () => {
  assert.equal(cleanClabe('012-180-00123456789-9'), '012180001234567899');
  assert.equal(cleanClabe('CLABE: 012 180 00123456789 9'), '012180001234567899');
  assert.equal(cleanClabe('0121800012345678991234'), '012180001234567899'); // extra digits are cut
  assert.equal(showClabe('012180001234567899'), '012 180 00123456789 9');
  assert.equal(showClabe('01218'), '012 18');
  assert.equal(showClabe(''), '');
  assert.equal(cleanClabe(showClabe('012180001234567899')), '012180001234567899');
});

test('debit card: 16 digits with the Luhn check digit; shown in groups of 4', async () => {
  const { cardValid, cardProblem, cleanCard, showCard, accountKind, accountValid, accountLabel, accountBank, showAccount } = await import('../src/chain.js');
  const card = '4111111111111111'; // the standard Luhn-valid test number
  assert.equal(cardValid(card), true);
  assert.equal(cardProblem('411111111111111'), 'short');
  assert.equal(cardProblem('4111111111111112'), 'check'); // last digit wrong
  assert.equal(cardProblem('4111111111111121'), 'check'); // two digits swapped
  assert.equal(cleanCard('4111-1111 1111-1111 99'), card);
  assert.equal(showCard(card), '4111 1111 1111 1111');
  // One stored value, two kinds: the length tells them apart.
  assert.equal(accountKind(card), 'card');
  assert.equal(accountKind(DEMO.nieta.clabe), 'clabe');
  assert.equal(accountValid(card), true);
  assert.equal(accountValid(DEMO.nieta.clabe), true);
  assert.equal(accountLabel(card), 'Tarjeta de débito');
  assert.equal(accountBank(card), null);
  assert.equal(accountBank(DEMO.nieta.clabe), 'BBVA');
  assert.equal(showAccount(DEMO.nieta.clabe), '012 180 00123456789 9');
});
