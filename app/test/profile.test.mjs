import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { zeroAddress as ZERO } from 'viem';
import { startLocalChain } from '../scripts/ganache.mjs';
import {
  connect,
  setupDemo,
  send,
  getProfile,
  resolveUsername,
  resolveKey,
  bankRefOf,
  bankKey,
  sealClabe,
  openClabe,
  makeBankKeys,
  readState,
  displayName,
  errorText,
  DEMO,
} from '../src/chain.js';

let server, c;
const revertName = async (p) => {
  try {
    await p;
  } catch (e) {
    return errorText(e);
  }
  assert.fail('expected revert');
};
const CID = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
const CLABE = '032180000118359719'; // only stored encrypted here, never validated (032 is not a SPEI bank code)

before(async () => {
  let cfg;
  ({ server, cfg } = await startLocalChain(8548));
  c = connect(cfg);
  await setupDemo(c, () => {});
});

after(() => server.close());

test('setupDemo publishes the cashier key and registers the nieta with an encrypted CLABE', async () => {
  assert.ok(await bankKey(c));
  assert.ok(c.cfg.keys.bank, 'the private half stays in the demo config (cashiers only)');
  const ref = await bankRefOf(c, c.addr.nieta);
  assert.ok(ref.startsWith('v1.') && !ref.includes(DEMO.nieta.clabe));
  assert.equal(await openClabe(ref, c.cfg.keys.bank), DEMO.nieta.clabe);
  const s = await readState(c);
  assert.equal(s.hasBank, true);
  assert.equal(s.clabe, DEMO.nieta.clabe);
});

test('one signature stores the profile and links the username; empty bankRef keeps the bank data', async () => {
  const before = await bankRefOf(c, c.addr.nieta);
  await send(c, 'nieta', 'remesa', 'setProfile', ['maria_mx', 'María', 'Recibo remesas de mi abuelita', CID, '']);
  const p = await getProfile(c, c.addr.nieta);
  assert.deepEqual({ ...p }, { username: 'maria_mx', name: 'María', description: 'Recibo remesas de mi abuelita', avatarCid: CID });
  assert.equal(await resolveUsername(c, 'maria_mx'), c.addr.nieta);
  assert.equal(await bankRefOf(c, c.addr.nieta), before);
  assert.equal(displayName(p, c.addr.nieta), '@maria_mx');
});

test('privacy: the CLABE is stored encrypted, is never a lookup key, and only the cashier key opens it', async () => {
  const ref = await sealClabe(CLABE, await bankKey(c));
  assert.ok(ref.length <= 256, `blob is ${ref.length} chars`);
  await send(c, 'cajeroMX', 'remesa', 'setProfile', ['ruben', 'Rubén', '', '', ref]);
  assert.equal(await resolveKey(c, 'ruben'), c.addr.cajeroMX);
  assert.equal(await resolveKey(c, CLABE), ZERO);
  const stored = await bankRefOf(c, c.addr.cajeroMX);
  assert.ok(!stored.includes(CLABE));
  assert.equal(await openClabe(stored, c.cfg.keys.bank), CLABE);
  const stranger = await makeBankKeys();
  assert.equal(await openClabe(stored, stranger.priv), null);
  assert.equal(await openClabe(stored, undefined), null);
  // Two encryptions of the same CLABE differ, so equal CLABEs cannot be matched on-chain.
  assert.notEqual(await sealClabe(CLABE, await bankKey(c)), ref);
});

test('an address without profile shows a short address', async () => {
  const p = await getProfile(c, c.addr.cajeroUS);
  assert.equal(p.username, '');
  assert.match(displayName(p, c.addr.cajeroUS), /^0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}$/);
});

test('username is unique (also against existing aliases), and changing it frees the old one', async () => {
  assert.equal(await revertName(send(c, 'abuelita', 'remesa', 'setProfile', ['maria_mx', '', '', '', ''])), 'UsernameTaken');
  await send(c, 'nieta', 'remesa', 'setProfile', ['maria2', 'María', '', CID, '']);
  assert.equal(await resolveUsername(c, 'maria_mx'), ZERO);
  await send(c, 'abuelita', 'remesa', 'setProfile', ['maria_mx', 'Abuelita', '', '', '']);
  assert.equal(await resolveUsername(c, 'maria_mx'), c.addr.abuelita);
});

test('invalid usernames, oversized fields and oversized bank data are rejected', async () => {
  for (const u of ['ab', 'Maria', '1maria', '_maria', 'con espacio', 'ñandu', 'x'.repeat(33)])
    assert.equal(await revertName(send(c, 'cajeroUS', 'remesa', 'setProfile', [u, '', '', '', ''])), 'InvalidProfile', u);
  assert.equal(await revertName(send(c, 'cajeroUS', 'remesa', 'setProfile', ['chelsea', 'x'.repeat(65), '', '', ''])), 'InvalidProfile');
  assert.equal(await revertName(send(c, 'cajeroUS', 'remesa', 'setProfile', ['chelsea', '', 'x'.repeat(281), '', ''])), 'InvalidProfile');
  assert.equal(await revertName(send(c, 'cajeroUS', 'remesa', 'setProfile', ['chelsea', '', '', 'x'.repeat(129), ''])), 'InvalidProfile');
  assert.equal(await revertName(send(c, 'cajeroUS', 'remesa', 'setProfile', ['chelsea', '', '', '', 'x'.repeat(257)])), 'InvalidKey');
});

test('only the reporter can change the cashier key', async () => {
  assert.equal(await revertName(send(c, 'nieta', 'remesa', 'setBankKey', ['x'])), 'NotReporter');
});
