// The transfer receipt as a PNG. Shared by the app and by the standalone page recibo.html (published on GitHub Pages),
// which the Polkadot App opens in the phone's browser so the image can really be downloaded there.
// No dependencies: the QR comes already computed (its modules), so recibo.html stays tiny.

/// Plain data of one receipt (everything already formatted as text):
/// { id, headline, amount, status, rows: [[label, value]…], qr: { size, bits } | null, footer }.
/// bits = the QR modules, row by row, packed 8 per byte, in base64.

export function packQr(modules) {
  const { size, data } = modules;
  const bytes = new Uint8Array(Math.ceil((size * size) / 8));
  for (let i = 0; i < size * size; i++) if (data[i]) bytes[i >> 3] |= 0x80 >> (i & 7);
  return { size, bits: toB64(bytes) };
}

const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/// Receipt data -> URL-safe text for the link's fragment (after "#": browsers never send it to the server).
export function encodeReceipt(data) {
  const utf8 = new TextEncoder().encode(JSON.stringify(data));
  let bin = '';
  for (const b of utf8) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeReceipt(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = fromB64(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || !Array.isArray(data.rows)) throw new Error('ReceiptUnreadable');
  return data;
}

const loadImage = (src) =>
  new Promise((res) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });

/// Draws the receipt and returns it as a PNG Blob. logoUrl: the Iris mark (optional).
export async function drawReceiptPng(data, logoUrl) {
  const W = 720;
  // Rows start at y=400, 58 px each; the QR box is 176 px; the footer sits 72 px above the bottom with room to spare.
  const H = (data.qr ? 700 : 490) + data.rows.length * 58;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const font = (w, px) => `${w} ${px}px Inter, system-ui, sans-serif`;
  g.fillStyle = '#0F0F10';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#1A1A1C';
  g.beginPath();
  g.roundRect(32, 32, W - 64, H - 64, 32);
  g.fill();

  const logo = logoUrl ? await loadImage(logoUrl) : null;
  if (logo) g.drawImage(logo, 72, 72, 64, 64);
  g.fillStyle = '#FFFFFF';
  g.font = font(800, 34);
  g.fillText('Iris', 152, 114);
  g.fillStyle = '#A1A1AA';
  g.font = font(600, 20);
  g.fillText('Comprobante de envío', 152, 140);
  g.textAlign = 'right';
  g.fillText(`#${data.id}`, W - 72, 114);
  g.textAlign = 'left';

  g.fillStyle = '#A1A1AA';
  g.font = font(600, 22);
  g.fillText(data.headline, 72, 220);
  g.fillStyle = '#4ADE80';
  g.font = font(800, 64);
  g.fillText(data.amount, 72, 292);
  g.fillStyle = '#FFFFFF';
  g.font = font(700, 22);
  g.fillText(data.status, 72, 336);

  let y = 400;
  g.strokeStyle = '#27272A';
  g.lineWidth = 2;
  for (const [k, v] of data.rows) {
    g.beginPath();
    g.moveTo(72, y - 34);
    g.lineTo(W - 72, y - 34);
    g.stroke();
    g.fillStyle = '#A1A1AA';
    g.font = font(500, 22);
    g.fillText(k, 72, y);
    g.fillStyle = '#FFFFFF';
    g.font = font(600, 22);
    g.textAlign = 'right';
    g.fillText(String(v), W - 72, y);
    g.textAlign = 'left';
    y += 58;
  }

  if (data.qr) {
    const { size } = data.qr;
    const bits = fromB64(data.qr.bits);
    g.fillStyle = '#FFFFFF';
    g.beginPath();
    g.roundRect(72, y, 176, 176, 16);
    g.fill();
    // Whole-pixel cells (no seams between them) centered in the white box, which leaves a quiet zone for scanners.
    const cell = Math.max(1, Math.floor(148 / size));
    const pad = (176 - cell * size) / 2;
    g.fillStyle = '#000000';
    for (let r = 0; r < size; r++)
      for (let c = 0; c < size; c++) {
        const i = r * size + c;
        if (bits[i >> 3] & (0x80 >> (i & 7))) g.fillRect(72 + pad + c * cell, y + pad + r * cell, cell, cell);
      }
    g.fillStyle = '#A1A1AA';
    g.font = font(500, 20);
    g.fillText('Escanéalo para ver el registro', 272, y + 70);
    g.fillText('público en la blockchain.', 272, y + 98);
  }
  g.fillStyle = '#63636B';
  g.font = font(500, 18);
  g.fillText(data.footer ?? 'Comisión 0% · Reglas públicas en un contrato inteligente', 72, H - 72);

  const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
  if (!blob) throw new Error('ReceiptDrawFailed');
  return blob;
}

/// Saves a Blob as a file with a normal download (works in Chrome, Safari, Edge, Firefox).
export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
