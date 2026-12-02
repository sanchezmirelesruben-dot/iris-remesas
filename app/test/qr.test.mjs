import { test } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import { parseRemesaQr, QR_PREFIX, DEMO } from '../src/chain.js';

test('parseRemesaQr: accepts only our prefix and a non-empty key', () => {
  assert.equal(parseRemesaQr(`${QR_PREFIX}${DEMO.nieta.nickname}`), 'maria');
  assert.equal(parseRemesaQr(`${QR_PREFIX}maria_mx`), 'maria_mx'); // the QR carries the @username, never the CLABE
  assert.equal(parseRemesaQr('remesa:  '), null);
  assert.equal(parseRemesaQr('https://example.com'), null);
  assert.equal(parseRemesaQr(null), null);
});

test('the recipient QR decodes back to the key with jsQR', async () => {
  const { default: jsQR } = await import('jsqr');
  const qr = QRCode.create(`${QR_PREFIX}maria`);
  const n = qr.modules.size, scale = 4, margin = 4, size = (n + 2 * margin) * scale;
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      if (qr.modules.get(y, x))
        for (let dy = 0; dy < scale; dy++)
          for (let dx = 0; dx < scale; dx++) {
            const i = (((y + margin) * scale + dy) * size + (x + margin) * scale + dx) * 4;
            px[i] = px[i + 1] = px[i + 2] = 0;
          }
  assert.equal(parseRemesaQr(jsQR(px, size, size)?.data), 'maria');
});

test('payment requests: QR and link carry the @username and an optional amount, and read back', async () => {
  const { cobroQr, cobroLink, parseCobro } = await import('../src/chain.js');
  assert.equal(cobroQr('maria'), 'remesa:maria');
  assert.equal(cobroQr('maria', '100'), 'remesa:maria?monto=100');
  assert.equal(cobroQr('maria', '0'), 'remesa:maria'); // no amount
  assert.equal(cobroLink('maria', '99.5'), 'https://iris-remesas.dot.li/#pagar/maria/99.5');
  assert.deepEqual(parseCobro('remesa:maria?monto=100'), { key: 'maria', amount: '100' });
  assert.deepEqual(parseCobro('remesa:maria'), { key: 'maria', amount: '' });
  assert.deepEqual(parseCobro('https://iris-remesas.dot.li/#pagar/maria/99.5'), { key: 'maria', amount: '99.5' });
  assert.deepEqual(parseCobro('pagar/Maria'), { key: 'maria', amount: '' });
  assert.deepEqual(parseCobro('remesa:maria?monto=abc'), { key: 'maria', amount: '' });
  assert.equal(parseCobro('https://example.com'), null);
  assert.equal(parseRemesaQr('remesa:maria?monto=100'), 'maria');
});
