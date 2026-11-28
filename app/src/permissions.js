// Turns Polkadot App (Host) permission and signing failures into short codes the screens explain in Spanish.
// Pure functions with no SDK import, so they run in node tests. Error class names come from the installed
// Product SDK 0.39.0 typings (@parity/product-sdk-signer, -host, -tx); each one sets `this.name`.

/// Outcome of requestResourceAllocation for one resource (@parity/truapi AllocationOutcome).
export const ALLOCATED = 'Allocated';
export const REJECTED = 'Rejected';
export const NOT_AVAILABLE = 'NotAvailable';

/// Codes after which the connection must be made again (the app goes back to the entry screen).
export const RECONNECT_CODES = new Set(['HostDisconnected', 'AllowanceExpired', 'HostSignedOut', 'HostSession']);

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

// ---------- failed transactions: what went wrong and how to recover ----------
// Patterns from the bootcamp workshop (BrandonFilth/polkadot-devnet-workshop, game/src/lib/txErrors.ts, 2026-11-20),
// tested by the organizers inside the Polkadot App.
const PIPELINE = /transaction-extension pipeline|extension ?version|txExtVersion|Unsupported(Extrinsic|Transaction|Extension)Version/i;
const NO_GAS = /Invalid\.?\s*Payment|StorageDepositNotEnoughFunds|StorageDepositLimitExhausted/i;
const SESSION = /Invalid\.?\s*(Stale|Future|AncientBirthBlock|BadProof|BadSigner)|\bnonce\b|outdated/i;
const CONNECTION = /disconnect|not connected|websocket|socket|network|Host provider|connection (closed|lost)|ECONN|fetch failed/i;

/// { type: "Invalid", value: { type: "Payment" } } -> "Invalid.Payment" (how polkadot-api nests enum errors).
function typePath(v) {
  const names = [];
  for (let x = v, n = 0; x && typeof x === 'object' && typeof x.type === 'string' && n < 6; x = x.value, n++) names.push(x.type);
  return names.join('.');
}

/// Everything an error says about itself (name, message, type and value, through its causes) as one string.
export function errorDetail(e) {
  const parts = [];
  const seen = new Set();
  const json = (v) => {
    try {
      return JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));
    } catch {
      return '';
    }
  };
  for (let x = e, n = 0; x && n < 8 && !seen.has(x); x = x.cause, n++) {
    seen.add(x);
    if (typeof x !== 'object') {
      parts.push(String(x));
      break;
    }
    // product-sdk-tx 0.5: TxValidityError / TxDispatchError carry `formatted` ("Invalid.Payment", "Revive.…") and the
    // raw nested payload in `reason` / `dispatchError` ({ type: "Invalid", value: { type: "Payment" } }).
    parts.push(x.name, x.message, x.formatted, x.type, typeof x.value === 'object' ? json(x.value) : x.value);
    for (const raw of [x.reason, x.dispatchError, x.value]) if (raw && typeof raw === 'object') parts.push(typePath(raw), json(raw));
  }
  return parts.filter(Boolean).join(' | ');
}

/// What went wrong with a transaction, when the app can do something about it:
/// 'pipeline' (the Host does not take the PGAS signature format), 'no-gas', 'session', 'connection'; null otherwise
/// (a contract revert or the user saying no are final, never retried).
export function txProblem(e) {
  if (hostErrorCode(e, 'sign') === 'SignRejected' || hostErrorCode(e, 'sign') === 'HostSignedOut') return null;
  const text = errorDetail(e);
  if (PIPELINE.test(text)) return 'pipeline';
  if (NO_GAS.test(text)) return 'no-gas';
  if (SESSION.test(text)) return 'session';
  if (CONNECTION.test(text) || hostErrorCode(e, 'sign') === 'HostDisconnected') return 'connection';
  return null;
}

/// Short code shown to the user for a problem that could not be recovered.
export const PROBLEM_CODE = { pipeline: 'TxPipeline', 'no-gas': 'NoGas', session: 'HostSession', connection: 'HostDisconnected' };

/// Runs a transaction with one automatic recovery, like the workshop's signWithRecovery:
///  - 'pipeline' -> switch to the old signature format (pipeline 0) and retry;
///  - 'no-gas'   -> ask the Host for the gas permission again and retry, unless the user says no;
///  - 'session' / 'connection' -> reconnect the account and retry.
/// recover = { toPipeline0(): Promise<boolean>, askGas(): Promise<'Allocated'|'Rejected'|'NotAvailable'>, relink(): Promise<boolean> }
/// Throws the final error as an Error whose message is a code the screens explain (SignRejected, NoGas, GasRejected…).
export async function withRecovery(attempt, recover) {
  let lastProblem = null;
  for (let tries = 0; tries < 2; tries++) {
    try {
      return await attempt();
    } catch (e) {
      const problem = txProblem(e);
      const code = hostErrorCode(e, 'sign');
      const final = (msg) => new Error(msg, { cause: e });
      if (tries === 1 || !problem) throw final(code ?? (problem ? PROBLEM_CODE[problem] : e?.message ?? String(e)));
      lastProblem = problem;
      let retry = false;
      if (problem === 'pipeline') retry = await recover.toPipeline0().catch(() => false);
      else if (problem === 'no-gas') {
        const outcome = await recover.askGas().catch(() => NOT_AVAILABLE);
        if (outcome === REJECTED) throw final('GasRejected');
        retry = true;
      } else retry = await recover.relink().catch(() => false);
      if (!retry) throw final(code ?? PROBLEM_CODE[problem]);
    }
  }
  throw new Error(PROBLEM_CODE[lastProblem] ?? 'TxFailed');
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
