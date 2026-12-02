// recibo.html: the receipt page the Polkadot App opens in the phone's browser (published on GitHub Pages).
// Reads the receipt from the link's fragment ("#r=…"), draws it with receipt.js and downloads it: inside the Polkadot
// App a download does nothing, in a normal browser it does.
import { decodeReceipt, downloadBlob, drawReceiptPng } from './receipt.js';

const $ = (id) => document.getElementById(id);
const msg = (text, cls = '') => {
  $('msg').textContent = text;
  $('msg').className = cls;
};

async function main() {
  const raw = new URLSearchParams(location.hash.slice(1)).get('r');
  if (!raw) return msg('Este enlace no trae ningún comprobante. Ábrelo desde la app de Iris.', 'bad');
  let data;
  try {
    data = decodeReceipt(raw);
  } catch {
    return msg('No pudimos leer este comprobante. Vuelve a tocar «Descargar» en la app.', 'bad');
  }
  const fileName = `iris-comprobante-${String(data.id).replace(/[^\w-]/g, '')}.png`;
  const blob = await drawReceiptPng(data, './iris-mark.png');
  $('shot').src = URL.createObjectURL(blob);
  $('shot').hidden = false;

  const save = () => {
    downloadBlob(blob, fileName);
    msg('Listo: revisa tus descargas. Ya puedes volver a la Polkadot App.', 'ok');
  };
  $('save').disabled = false;
  $('save').onclick = save;

  const file = new File([blob], fileName, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    $('share').hidden = false;
    $('share').onclick = () => navigator.share({ files: [file], title: 'Comprobante Iris' }).catch(() => {});
  }

  // Try once right away; some browsers want a tap first, so the button stays.
  try {
    save();
  } catch {
    msg('Toca «Descargar comprobante» para guardarlo.');
  }
}

main().catch(() => msg('Algo falló al preparar el comprobante. Recarga la página.', 'bad'));
