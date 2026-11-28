import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocationCode, hostErrorCode, RECONNECT_CODES } from '../src/permissions.js';

// Same shape as the SDK errors: a class that sets `this.name`, sometimes wrapped as `cause`.
const sdkError = (name, extra = {}, cause) => Object.assign(new Error(name, { cause }), { name }, extra);

test('a "no" on the phone is a cancelled connection while connecting and a cancelled signature while signing', () => {
  assert.equal(hostErrorCode(sdkError('HostRejectedError'), 'connect'), 'HostConnectRejected');
  assert.equal(hostErrorCode(sdkError('HostRejectedError'), 'sign'), 'SignRejected');
  assert.equal(hostErrorCode(sdkError('TxSigningRejectedError'), 'sign'), 'SignRejected');
  // SigningFailedError that wraps the user's rejection still reads as a rejection.
  assert.equal(hostErrorCode(sdkError('SigningFailedError', {}, sdkError('HostRejectedError')), 'sign'), 'SignRejected');
  assert.equal(hostErrorCode(sdkError('SigningFailedError'), 'sign'), 'SignFailed');
});

test('signed out, no account, timeouts, disconnection and expired permission get their own code', () => {
  assert.equal(hostErrorCode(sdkError('HostRejectedError', { nonTransient: true }), 'connect'), 'HostSignedOut');
  assert.equal(hostErrorCode(sdkError('NoAccountsError')), 'HostNoAccount');
  assert.equal(hostErrorCode(sdkError('TimeoutError')), 'HostTimeout');
  assert.equal(hostErrorCode(sdkError('TxTimeoutError')), 'HostTimeout');
  assert.equal(hostErrorCode(sdkError('HostDisconnectedError')), 'HostDisconnected');
  assert.equal(hostErrorCode(new Error('wrapped', { cause: sdkError('AllowanceExpiredError') })), 'AllowanceExpired');
  for (const c of ['HostDisconnected', 'AllowanceExpired', 'HostSignedOut']) assert.ok(RECONNECT_CODES.has(c));
  assert.ok(!RECONNECT_CODES.has('SignRejected'), 'a cancelled signature keeps the connection');
});

test('contract reverts and other errors are not mistaken for permission problems', () => {
  assert.equal(hostErrorCode(new Error('UnknownKey')), null);
  assert.equal(hostErrorCode(null), null);
});

test('resource allocation: the "no" comes inside an ok result', () => {
  const ok = (outcome) => ({ ok: true, value: [outcome] });
  assert.equal(allocationCode(ok('Allocated'), 'gas'), null);
  assert.equal(allocationCode(ok('Rejected'), 'gas'), 'GasRejected');
  assert.equal(allocationCode(ok('NotAvailable'), 'gas'), null, 'no gas to give: go on, the account may pay its fees');
  assert.equal(allocationCode({ ok: false, error: new Error('x') }, 'gas'), null);
  assert.equal(allocationCode(ok('Allocated'), 'bulletin'), null);
  assert.equal(allocationCode(ok('Rejected'), 'bulletin'), 'BulletinNotAllowed');
  assert.equal(allocationCode(ok('NotAvailable'), 'bulletin'), 'BulletinUnavailable');
  assert.equal(allocationCode({ ok: false, error: new Error('x') }, 'bulletin'), 'BulletinUnavailable');
});

// ---------- failed transactions: classification and one automatic recovery ----------
import { errorDetail, txProblem, withRecovery } from '../src/permissions.js';

// Shapes like the SDK's: a TxError subclass with a dispatch error, or plain errors wrapping a cause.
// Before inclusion the SDK throws TxValidityError (formatted + nested reason); the bare nested shape is read too.
const dispatch = (type) => Object.assign(new Error('Transaction is invalid'), { name: 'TxValidityError', formatted: 'Invalid.' + type, reason: { type: 'Invalid', value: { type } } });
const nestedOnly = (type) => Object.assign(new Error('Transaction invalid'), { name: 'TxError', reason: { type: 'Invalid', value: { type } } });

test('errorDetail reads names, messages and dispatch errors through the cause chain', () => {
  const e = new Error('outer', { cause: dispatch('Payment') });
  assert.match(errorDetail(e), /outer/);
  assert.match(errorDetail(e), /TxValidityError/);
  assert.match(errorDetail(e), /Invalid.Payment/);
  assert.match(errorDetail(e), /Payment/);
  assert.equal(errorDetail(null), '');
});

test('txProblem tells pipeline, missing gas, stale session and dropped connection apart', () => {
  assert.equal(txProblem(new Error('Unsupported transaction-extension pipeline version 1')), 'pipeline');
  assert.equal(txProblem(dispatch('Payment')), 'no-gas', 'Invalid.Payment');
  assert.equal(txProblem(nestedOnly('Payment')), 'no-gas', 'nested reason only');
  assert.equal(txProblem(new Error('Revive.StorageDepositNotEnoughFunds')), 'no-gas');
  assert.equal(txProblem(dispatch('Stale')), 'session');
  assert.equal(txProblem(new Error('WebSocket connection closed')), 'connection');
  assert.equal(txProblem(sdkError('HostDisconnectedError')), 'connection');
  // Final answers: never retried.
  assert.equal(txProblem(sdkError('TxSigningRejectedError')), null, 'the user said no');
  assert.equal(txProblem(new Error('UnknownKey')), null, 'contract revert');
});

const recoverySpy = (over = {}) => {
  const calls = [];
  return {
    calls,
    toPipeline0: async () => (calls.push('pipeline0'), over.pipeline0 ?? true),
    askGas: async () => (calls.push('gas'), over.gas ?? 'Allocated'),
    relink: async () => (calls.push('relink'), over.relink ?? true),
  };
};
const failingThen = (...results) => {
  let i = 0;
  return async () => {
    const r = results[i++];
    if (r instanceof Error) throw r;
    return r;
  };
};

test('withRecovery: the Host refuses the PGAS signature -> signs with the old format and succeeds', async () => {
  const rec = recoverySpy();
  const hash = await withRecovery(failingThen(new Error('UnsupportedExtensionVersion'), '0xabc'), rec);
  assert.equal(hash, '0xabc');
  assert.deepEqual(rec.calls, ['pipeline0']);
});

test('withRecovery: out of gas -> asks for gas again and retries; a "no" ends with GasRejected', async () => {
  const ok = recoverySpy();
  assert.equal(await withRecovery(failingThen(dispatch('Payment'), '0x1'), ok), '0x1');
  assert.deepEqual(ok.calls, ['gas']);
  const no = recoverySpy({ gas: 'Rejected' });
  await assert.rejects(withRecovery(failingThen(dispatch('Payment'), '0x1'), no), /^Error: GasRejected$/);
});

test('withRecovery: stale session or dropped connection -> reconnects once; if it fails again it stops', async () => {
  const rec = recoverySpy();
  assert.equal(await withRecovery(failingThen(dispatch('Stale'), '0x2'), rec), '0x2');
  assert.deepEqual(rec.calls, ['relink']);
  const twice = recoverySpy();
  await assert.rejects(withRecovery(failingThen(new Error('socket hang up'), new Error('socket hang up')), twice), /HostDisconnected/);
  assert.deepEqual(twice.calls, ['relink'], 'only one retry');
  const cannot = recoverySpy({ relink: false });
  await assert.rejects(withRecovery(failingThen(dispatch('Stale')), cannot), /HostSession/);
});

test('withRecovery: a cancelled signature or a contract revert is reported as is, with no retry', async () => {
  const rec = recoverySpy();
  await assert.rejects(withRecovery(failingThen(sdkError('TxSigningRejectedError')), rec), /SignRejected/);
  await assert.rejects(withRecovery(failingThen(new Error('UnknownKey')), rec), /^Error: UnknownKey$/);
  assert.deepEqual(rec.calls, []);
});
