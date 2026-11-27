// Turns Polkadot App (Host) permission and signing failures into short codes the screens explain in Spanish.
// Pure functions with no SDK import, so they run in node tests. Error class names come from the installed
// Product SDK 0.39.0 typings (@parity/product-sdk-signer, -host, -tx); each one sets `this.name`.

/// Outcome of requestResourceAllocation for one resource (@parity/truapi AllocationOutcome).
export const ALLOCATED = 'Allocated';
export const REJECTED = 'Rejected';
export const NOT_AVAILABLE = 'NotAvailable';

/// Codes after which the connection must be made again (the app goes back to the entry screen).
export const RECONNECT_CODES = new Set(['HostDisconnected', 'AllowanceExpired', 'HostSignedOut']);

const chain = (e) => {
  const out = [];
  for (let x = e, n = 0; x && n < 8; x = x.cause, n++) out.push(x);
  return out;
};

/// Short code for a Host failure, or null when it is not a Host/SDK failure (e.g. a contract revert).
/// stage: 'connect' while linking the account and asking for gas, 'sign' while signing a movement.
export function hostErrorCode(e, stage = 'sign') {
  const errs = chain(e);
  const has = (...names) => errs.find((x) => names.includes(x?.name));
  // The user said no on the phone. Checked first: a SigningFailedError often wraps the real rejection.
  const rejected = has('HostRejectedError', 'TxSigningRejectedError');
  if (rejected) {
    if (rejected.nonTransient) return 'HostSignedOut'; // signed out / not connected: an expected state, not a "no"
    return stage === 'connect' ? 'HostConnectRejected' : 'SignRejected';
  }
  if (has('AllowanceExpiredError')) return 'AllowanceExpired';
  if (has('NoAccountsError', 'AccountNotFoundError')) return 'HostNoAccount';
  if (has('TimeoutError', 'HostTimeoutError', 'TxTimeoutError')) return 'HostTimeout';
  if (has('HostDisconnectedError', 'HostUnavailableError', 'DestroyedError')) return 'HostDisconnected';
  if (has('SigningFailedError')) return 'SignFailed';
  return null;
}

/// Code for a resource allocation result ({ ok, value: AllocationOutcome[] } | { ok: false, error }), null if granted.
export function allocationCode(result, resource) {
  const outcome = result?.ok ? result.value?.[0] : null;
  if (outcome === ALLOCATED) return null;
  // Gas: only a clear "no" stops the connection. If the Host has no gas to give (or the call fails) the account may
  // still pay its own fees, so we go on and a failed movement explains itself.
  if (resource === 'gas') return outcome === REJECTED ? 'GasRejected' : null;
  return outcome === REJECTED ? 'BulletinNotAllowed' : 'BulletinUnavailable';
}
