// Profile photos: always a small square JPEG (one data type, ~20 KB), identified by its CID.
// Inside the Polkadot App the bytes go to Bulletin through the Host (host.js). On the local demo chain there is no
// Bulletin, so the bytes stay in this browser under their real CID ("Bulletin simulado"), like Zelle/SPEI are simulated.

export const PHOTO_SIZE = 256;
export const PHOTO_QUALITY = 0.85;

/// Crops the center square of an image file and encodes it as a JPEG of PHOTO_SIZE × PHOTO_SIZE.
export async function squareJpeg(file, size = PHOTO_SIZE, quality = PHOTO_QUALITY) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('PhotoUnreadable'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', quality));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { bytes, dataUrl: cv.toDataURL('image/jpeg', quality) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// RFC 4648 base32, lowercase, no padding (multibase prefix "b").
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/// CIDv1, raw codec (0x55), sha2-256 multihash (0x12, 32 bytes): the standard IPFS "bafkrei…" CID of these bytes.
export async function localCid(bytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return 'b' + base32(new Uint8Array([0x01, 0x55, 0x12, 0x20, ...digest]));
}

const key = (id) => `iris.bulletin.${id}`;

/// Simulated Bulletin for the local demo: keep the photo in this browser under its CID.
export function localPut(id, dataUrl) {
  try {
    localStorage.setItem(key(id), dataUrl);
    return true;
  } catch {
    return false;
  }
}

export function localGet(id) {
  try {
    return localStorage.getItem(key(id));
  } catch {
    return null;
  }
}

/// A key the Host gave us ("0x…") or a CID we computed ("bafk…").
export const isHostKey = (id) => /^0x[0-9a-f]+$/i.test(id ?? '');
