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
