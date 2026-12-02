// Signing from inside the Polkadot App (the Host) with the Product SDK 0.39.0.
// Follows the polkadot-products-devnet skill (references/app-sdk.md, "Flujo completo") and the patterns the bootcamp
// organizers tested in the Polkadot App (BrandonFilth/polkadot-devnet-workshop, game/src/hub/hub.ts, 2026-11-20).
// Browser only.
import { createChainClient } from '@parity/product-sdk/chain';
import { createContract, createContractRuntimeFromClient } from '@parity/product-sdk/contracts';
import {
  getAccountsProvider,
  getNotificationManager,
  getPreimageManager,
  getTruApi,
  isInsideContainer,
  navigateTo,
  requestDevicePermission,
  requestResourceAllocation,
} from '@parity/product-sdk/host';
import { SignerManager } from '@parity/product-sdk/wallet';
import { devnet_asset_hub } from '@parity/product-sdk-descriptors/devnet-asset-hub';
import { MockUSD, Remesa, RemesaInversa } from './chain.js';
import { ALLOCATED, NOT_AVAILABLE, REJECTED, allocationCode, hostErrorCode, withRecovery } from './permissions.js';

// Rethrows a Host failure as its short code (the screens explain it); anything else goes through unchanged.
const asHostError = (e, stage) => {
  const code = hostErrorCode(e, stage);
  return code ? new Error(code, { cause: e }) : e;
};

// One Product account per person: the same account sends and receives, so a person has one @username, one profile
// and one history. (Until 2026-12-01 receiving used a second account, index 1; what it holds stays on chain.)
export const PRODUCT_INDEX = 0;

// Signature format ("transaction-extension pipeline"). Since Asset Hub runtime 2005005 (5 Nov 2026) there are two:
// 0, what SignerAccount.getSigner() uses, charges the fee in PAS, which Product accounts do not have; 1 carries AsPgas
// and charges it in PGAS, the gas the Host gives the app. We sign with 1 and fall back to 0 for the rest of the
// session if the Host does not take it (paritytech/product-sdk#339; workshop config.ts TX_EXT_VERSION).
const PIPELINE_PGAS = 1;
const PRODUCT_CONTEXT_MS = 3_000;
const PROVIDER_MS = 10_000;
const ALLOWANCE_MS = 60_000; // the user may take a while to read the gas prompt

/// "remesa.dot", "remesa.dot.li", "remesa.app.dot.li", "remesa.dev-dot.li", "remesa.app.dev-dot.li" -> "remesa.dot".
export function productIdFromHost(hostname) {
  const m = hostname.toLowerCase().match(/^([a-z0-9-]+)\.(?:app\.)?(?:dot|dot\.li|dev-dot\.li)$/);
  return m ? `${m[1]}.dot` : null;
}

const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

export const inHost = () => withTimeout(isInsideContainer().catch(() => false), 3000, false);
/// The app's .dot name as the Host knows it (getProductContext); if the Host does not answer in time, read it from
/// the URL. Every Product account is derived from this name.
async function productIdNow() {
  try {
    const api = await withTimeout(getTruApi(), PRODUCT_CONTEXT_MS, null);
    if (api?.system?.getProductContext) {
      const ctx = await withTimeout(
        api.system.getProductContext().match(
          (v) => v,
          () => null,
        ),
        PRODUCT_CONTEXT_MS,
        null,
      );
      if (ctx?.productId) return ctx.productId;
    }
  } catch {}
  return productIdFromHost(location.hostname);
}

/// Signer for the current pipeline. Pipeline 1 comes from the Host's accounts provider; if that fails we stay on 0.
async function signerFor(h) {
  if (h.txExtVersion !== 0) {
    try {
      const provider = await withTimeout(getAccountsProvider(), PROVIDER_MS, null);
      if (!provider) throw new Error('the Host did not hand over its accounts provider');
      return provider.getProductAccountSigner(
        { dotNsIdentifier: h.productId, derivationIndex: h.index, publicKey: h.me.publicKey },
        { txExtVersion: h.txExtVersion },
      );
    } catch {
      h.txExtVersion = 0;
    }
  }
  return h.me.getSigner();
}

/// One handle per contract the person signs: Remesa, and RemesaInversa (MX -> US) when this build has it.
async function bindContract(h) {
  const signer = await signerFor(h);
  const opts = { defaultOrigin: h.me.address, defaultSigner: signer };
  h.contracts = { remesa: createContract(h.runtime, h.remesa, Remesa.abi, opts) };
  if (h.inversa) h.contracts.inversa = createContract(h.runtime, h.inversa, RemesaInversa.abi, opts);
  // The digital dollar (MockUSD in the demo): a cashier approves and deposits collateral from the phone.
  if (h.usd) h.contracts.usd = createContract(h.runtime, h.usd, MockUSD.abi, opts);
  h.contract = h.contracts.remesa;
}

/// Prompt 1: link the person's Product account (also used to reconnect after a dropped or stale session).
async function linkAccount(h) {
  const manager = new SignerManager({ dappName: h.productId, ss58Prefix: 42, hostTimeout: 30_000, maxRetries: 1, persistence: null });
  const connected = await manager.connect();
  if (!connected.ok) throw connected.error;
  const account = await manager.getProductAccount(h.productId, h.index);
  if (!account.ok) throw account.error;
  try {
    h.manager?.destroy?.();
  } catch {}
  h.manager = manager;
  h.me = account.value;
  await bindContract(h);
}

/// Prompt 2: gas allowance (PGAS). The Host answers "ok" even when the user says no: the "no" is inside the outcome.
async function askGas(h) {
  const r = await withTimeout(requestResourceAllocation([{ tag: 'SmartContractAllowance', value: { tag: 'Index', value: h.index } }]), ALLOWANCE_MS, null);
  const outcome = r?.ok ? r.value[0] : null;
  h.gas = outcome === ALLOCATED || outcome === REJECTED ? outcome : NOT_AVAILABLE;
  return h.gas;
}

/// Connects the person's Product account and asks for gas. Like the workshop, the account stays connected whatever the
/// gas answer is: h.gas tells the screen whether to warn, and a movement that fails for lack of gas asks again.
export async function connectHost(remesa, index = PRODUCT_INDEX, inversa = '', usd = '') {
  const productId = await productIdNow();
  if (!productId) throw new Error(`No reconozco el dominio ${location.hostname}`);
  const h = { remesa, inversa, usd, productId, index, txExtVersion: PIPELINE_PGAS, gas: null };
  try {
    const client = await createChainClient({ chains: { assetHub: devnet_asset_hub } });
    h.runtime = createContractRuntimeFromClient(client.raw.assetHub, devnet_asset_hub, { at: 'best' });
    await linkAccount(h);
    await askGas(h);
    return h;
  } catch (e) {
    throw asHostError(e, 'connect');
  }
}

// ---------- opening a web page outside the app ----------
// Product SDK 0.39 navigateTo: "an `https://` URL opens externally" (the phone's browser). The Host asks the person
// first (device permission "OpenUrl"); a "no" comes back as NavigateToErr::PermissionDenied.

/// Opens `url` in the phone's browser. Returns 'opened', 'denied' (the person said no) or 'failed'.
export async function openExternal(url) {
  try {
    const asked = await withTimeout(requestDevicePermission('OpenUrl'), ALLOWANCE_MS, null);
    if (asked?.ok && asked.value === false) return 'denied';
  } catch {} // an older Host without this permission: navigateTo still asks on its own
  try {
    const r = await withTimeout(navigateTo(url), ALLOWANCE_MS, null);
    if (r?.ok) return 'opened';
    return /PermissionDenied/i.test(JSON.stringify(r?.error ?? '') + String(r?.error?.message ?? '')) ? 'denied' : 'failed';
  } catch {
    return 'failed';
  }
}

/// Asks one of the Host's device permissions ("Biometrics", "Clipboard"…). true / false / null (cannot ask here).
export async function askDevicePermission(kind) {
  try {
    const r = await withTimeout(requestDevicePermission(kind), ALLOWANCE_MS, null);
    return r?.ok ? r.value === true : null;
  } catch {
    return null;
  }
}

// ---------- phone notifications ----------
// Product SDK 0.39 getNotificationManager().push({ text, scheduledAt? }) shows a notification of the phone; the
// device permission "Notifications" is asked first (one prompt). The app sends them itself when it sees a change in
// the person's transfers, so they arrive while the app is open or in the background. POR VERIFICAR: whether the
// Polkadot App keeps the app running in the background, and for how long.

/// Asks for the "Notifications" permission. true / false (the person said no) / null (this Host cannot).
export async function askNotifications() {
  try {
    const r = await withTimeout(requestDevicePermission('Notifications'), ALLOWANCE_MS, null);
    return r?.ok ? r.value === true : null;
  } catch {
    return null;
  }
}

/// Shows a notification now, or at `at` (Unix ms). Returns its id, or null if it could not.
export async function pushNotification(text, at) {
  try {
    const nm = await withTimeout(getNotificationManager(), PROVIDER_MS, null);
    if (!nm) return null;
    return await nm.push(at ? { text, scheduledAt: BigInt(Math.round(at)) } : { text });
  } catch {
    return null;
  }
}

// ---------- more than one account ----------
// The Host gives this app one Product account per derivation index (0, 1, 2…), all under the same person. Index 0 is
// the usual one; "Crear otra cuenta" uses the next index that has no profile yet.

/// The address (lowercase h160) of the Product account at `index`, without switching to it (no prompt).
export async function productAddress(h, index) {
  const account = await h.manager.getProductAccount(h.productId, index);
  if (!account.ok) throw asHostError(account.error, 'connect');
  return account.value.h160Address;
}

/// A connection to the account at `index` that reuses h's link with the Host and chain client. Asks for that account's
/// gas, like the first connection.
export async function connectIndex(h, index) {
  try {
    const account = await h.manager.getProductAccount(h.productId, index);
    if (!account.ok) throw account.error;
    const next = { remesa: h.remesa, inversa: h.inversa, usd: h.usd, productId: h.productId, runtime: h.runtime, manager: h.manager, index, me: account.value, txExtVersion: PIPELINE_PGAS, gas: null };
    await bindContract(next);
    await askGas(next);
    return next;
  } catch (e) {
    throw asHostError(e, 'connect');
  }
}

// The contract error name (e.g. "UnknownKey") when the SDK decoded it, else the dispatch error type.
const revertName = (e) => e?.decoded?.errorName ?? e?.type ?? e?.message ?? String(e);

/// One try: simulate first (free, gives the revert reason), then sign on the phone.
async function sendOnce(h, functionName, args, target = 'remesa') {
  const fn = h.contracts[target]?.[functionName];
  if (!fn) throw new Error(`${functionName}: contrato ${target} no disponible`);
  const preview = await fn.query(...args, { origin: h.me.address });
  if (!preview.success) throw new Error(revertName(preview.value), { cause: preview.value });
  const sent = await fn.tx(...args, { waitFor: 'best-block', timeoutMs: 300_000 });
  if (!sent.ok) throw sent.error instanceof Error ? sent.error : new Error(revertName(sent.error), { cause: sent.error });
  if (!sent.value.ok) throw new Error(`${functionName} falló en la cadena`);
  return sent.value.txHash;
}

/// Signs a movement, one signature at a time, with one automatic recovery (permissions.js withRecovery):
/// old signature format if the Host refuses the PGAS one, the gas permission again if gas ran out, or a reconnect.
export function hostSend(h, functionName, args, target = 'remesa') {
  return withRecovery(() => sendOnce(h, functionName, args, target), {
    toPipeline0: async () => {
      if (h.txExtVersion === 0) return false;
      h.txExtVersion = 0;
      await bindContract(h);
      return true;
    },
    askGas: () => askGas(h),
    relink: async () => {
      await linkAccount(h);
      return true;
    },
  });
}

// ---------- Bulletin (profile photos) ----------
// From @parity/product-sdk-host 0.28 types: requestResourceAllocation([{ tag: 'BulletinAllowance' }]) asks the Host for
// Bulletin storage quota (one prompt), and the preimage manager uploads (submit -> 0x key) and reads (lookup) through
// the Host. Not yet tried on a phone: POR VERIFICAR in the Polkadot App.
let bulletinAsked = false;

// Seen on a phone (2026-12-02): "preimage submit failed: … failed to get metadata for block … subscription dropped".
// The Host's link to the chain dropped for a moment; the same upload works a few seconds later. A "no" from the user or
// an expired allowance is not retried.
const BULLETIN_RETRY_DELAYS_MS = [1_500, 4_000];
const isTransientBulletin = (e) => !hostErrorCode(e, 'sign') || hostErrorCode(e, 'sign') === 'HostTimeout';

async function submitWithRetry(pm, bytes) {
  for (let i = 0; ; i++) {
    try {
      return await pm.submit(bytes);
    } catch (e) {
      if (i >= BULLETIN_RETRY_DELAYS_MS.length || !isTransientBulletin(e)) {
        // A dropped link that never came back: a short code the screens explain, not the raw Host text.
        throw isTransientBulletin(e) ? new Error('BulletinUnavailable', { cause: e }) : e;
      }
      await new Promise((r) => setTimeout(r, BULLETIN_RETRY_DELAYS_MS[i]));
    }
  }
}

/// Uploads bytes to Bulletin through the Host and returns the preimage key ("0x…").
export async function bulletinUpload(bytes) {
  try {
    if (!bulletinAsked) {
      // Prompt 3 (only when a photo is saved). A "no" comes back inside the outcome, not as an error.
      const r = await requestResourceAllocation([{ tag: 'BulletinAllowance', value: undefined }]);
      const problem = allocationCode(r, 'bulletin');
      if (problem) throw new Error(problem); // not remembered: the next try asks again
      bulletinAsked = true;
    }
    const pm = await getPreimageManager();
    if (!pm) throw new Error('BulletinUnavailable');
    return await submitWithRetry(pm, bytes);
  } catch (e) {
    const code = hostErrorCode(e, 'sign');
    if (code === 'AllowanceExpired') bulletinAsked = false; // ask for a fresh allowance next time
    throw code ? new Error(code, { cause: e }) : e;
  }
}

/// Reads bytes for a preimage key through the Host; null if not found in time.
export async function bulletinLookup(key, timeoutMs = 20_000) {
  const pm = await getPreimageManager();
  if (!pm) return null;
  return new Promise((resolve) => {
    let sub;
    const done = (v) => {
      clearTimeout(timer);
      try {
        sub?.unsubscribe();
      } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    sub = pm.lookup(key, (bytes) => bytes && done(bytes));
    sub?.onInterrupt?.(() => done(null));
  });
}
