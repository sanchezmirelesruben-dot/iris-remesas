import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toEnglish } from '../src/i18n.js';

test('toEnglish: exact phrases, pieces between values, patterns and dates', () => {
  assert.equal(toEnglish('¡Hola!'), 'Hi!');
  assert.equal(toEnglish('  Enviar dinero  '), 'Send money');
  assert.equal(toEnglish('Hoy toca enviar'), "Today's transfer:");
  assert.equal(toEnglish('Recibiste $100.00 USD'), 'You received $100.00 USD');
  assert.equal(toEnglish('Paso 2 de 3'), 'Step 2 of 3');
  assert.equal(toEnglish('Envío a EE. UU. #2 · 2 dic 2026, 12:18 a.m.'), 'Transfer to the US #2 · 2 dic 2026, 12:18 a.m.');
  assert.equal(toEnglish('2 dic 2026, 12:18 a.m.'), '2 Dec 2026, 12:18 a.m.');
  assert.equal(toEnglish('@maria'), null); // names and amounts stay as they are
  assert.equal(toEnglish('$1,935.95 MXN'), null);
});
