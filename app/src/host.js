// Signing from inside the Polkadot App (the Host) with the Product SDK 0.39.0.
// Follows the polkadot-products-devnet skill (references/app-sdk.md, "Flujo completo") and the patterns the bootcamp
// organizers tested in the Polkadot App (BrandonFilth/polkadot-devnet-workshop, game/src/hub/hub.ts, 2026-11-20).
// Browser only.
import { createChainClient } from '@parity/product-sdk/chain';
import { createContract, createContractRuntimeFromClient } from '@parity/product-sdk/contracts';
import { getAccountsProvider, getPreimageManager, getTruApi, isInsideContainer, navigateTo, requestResourceAllocation } from '@parity/product-sdk/host';
import { SignerManager } from '@parity/product-sdk/wallet';
import { devnet_asset_hub } from '@parity/product-sdk-descriptors/devnet-asset-hub';
import { Remesa } from './chain.js';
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

/// Where "Salir de la app" sends the user inside the Polkadot App: its app search. The SDK has no "close the
/// product" call; navigateTo with a .dot link opens another app/route inside the container (product-sdk-host 0.39
/// typings, navigateTo, whose own example is "https://search.dot"). POR VERIFICAR on a phone.
export const EXIT_URL = 'https://search.dot';

/// Leaves Iris inside the Polkadot App. true if the Host took the navigation; false to fall back to the goodbye screen.
export async function leaveHost() {
  try {
    const r = await withTimeout(navigateTo(EXIT_URL), 3000, null);
    return !!r?.ok;
  } catch {
    return false;
  }
}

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

async function bindContract(h) {
  const signer = await signerFor(h);
  h.contract = createContract(h.runtime, h.remesa, Remesa.abi, { defaultOrigin: h.me.address, defaultSigner: signer });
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
export async function connectHost(remesa) {
  const productId = await productIdNow();
  if (!productId) throw new Error(`No reconozco el dominio ${location.hostname}`);
  const h = { remesa, productId, index: PRODUCT_INDEX, txExtVersion: PIPELINE_PGAS, gas: null };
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

// The contract error name (e.g. "UnknownKey") when the SDK decoded it, else the dispatch error type.
const revertName = (e) => e?.decoded?.errorName ?? e?.type ?? e?.message ?? String(e);

/// One try: simulate first (free, gives the revert reason), then sign on the phone.
async function sendOnce(h, functionName, args) {
  const fn = h.contract[functionName];
  const preview = await fn.query(...args, { origin: h.me.address });
  if (!preview.success) throw new Error(revertName(preview.value), { cause: preview.value });
  const sent = await fn.tx(...args, { waitFor: 'best-block', timeoutMs: 300_000 });
  if (!sent.ok) throw sent.error instanceof Error ? sent.error : new Error(revertName(sent.error), { cause: sent.error });
  if (!sent.value.ok) throw new Error(`${functionName} falló en la cadena`);
  return sent.value.txHash;
}

/// Signs a movement, one signature at a time, with one automatic recovery (permissions.js withRecovery):
/// old signature format if the Host refuses the PGAS one, the gas permission again if gas ran out, or a reconnect.
export function hostSend(h, functionName, args) {
  return withRecovery(() => sendOnce(h, functionName, args), {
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
    return await pm.submit(bytes);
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
