import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { base32, localCid, isHostKey } from '../src/photo.js';

// Decode the base32 body back to bytes, to check the CID really wraps sha256(bytes).
const unbase32 = (s) => {
  const A = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of s) {
    value = (value << 5) | A.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
};

test('base32 matches RFC 4648 test vectors (lowercase, no padding)', () => {
  const enc = (s) => base32(new TextEncoder().encode(s));
  assert.equal(enc(''), '');
  assert.equal(enc('f'), 'my');
  assert.equal(enc('fo'), 'mzxq');
  assert.equal(enc('foo'), 'mzxw6');
  assert.equal(enc('foob'), 'mzxw6yq');
  assert.equal(enc('fooba'), 'mzxw6ytb');
  assert.equal(enc('foobar'), 'mzxw6ytboi');
});

test('localCid is a CIDv1 raw sha2-256 ("bafkrei…") of exactly these bytes', async () => {
  const bytes = new TextEncoder().encode('hola iris');
  const cid = await localCid(bytes);
  assert.match(cid, /^bafkrei[a-z2-7]{52}$/);
  const raw = unbase32(cid.slice(1));
  assert.deepEqual([...raw.slice(0, 4)], [0x01, 0x55, 0x12, 0x20]);
  assert.deepEqual(Buffer.from(raw.slice(4)), createHash('sha256').update(bytes).digest());
  assert.notEqual(await localCid(new TextEncoder().encode('hola iris!')), cid);
  assert.ok(cid.length <= 128, 'fits the contract avatarCid limit');
});

test('isHostKey tells Host preimage keys from CIDs', () => {
  assert.equal(isHostKey('0xabc123'), true);
  assert.equal(isHostKey('bafkreiabc'), false);
  assert.equal(isHostKey(''), false);
});

test('photo renewal: days left from when this device saved it, and the same bytes back from the kept copy', async () => {
  const { markSaved, daysLeft, dataUrlBytes, KEEP_DAYS } = await import('../src/photo.js');
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  try {
    const day = 24 * 60 * 60 * 1000;
    const t0 = Date.UTC(2026, 11, 1);
    assert.equal(daysLeft('0xabc', t0), null); // not saved from this device: no reminder
    markSaved('0xabc', t0);
    assert.equal(daysLeft('0xabc', t0), KEEP_DAYS);
    assert.equal(daysLeft('0xabc', t0 + 10 * day), 4);
    assert.equal(daysLeft('0xabc', t0 + 14 * day), 0);
    assert.ok(daysLeft('0xabc', t0 + 20 * day) < 0);
  } finally {
    delete globalThis.localStorage;
  }
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const dataUrl = `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
  assert.deepEqual(dataUrlBytes(dataUrl), bytes);
});
