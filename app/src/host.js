// Signing from inside the Polkadot App (the Host) with the Product SDK 0.39.0.
// Follows the polkadot-products-devnet skill (references/app-sdk.md, "Flujo completo"). Browser only.
import { createChainClient } from '@parity/product-sdk/chain';
import { createContract, createContractRuntimeFromClient } from '@parity/product-sdk/contracts';
import { getPreimageManager, isInsideContainer, requestResourceAllocation } from '@parity/product-sdk/host';
import { SignerManager } from '@parity/product-sdk/wallet';
import { devnet_asset_hub } from '@parity/product-sdk-descriptors/devnet-asset-hub';
import { Remesa } from './chain.js';
import { allocationCode, hostErrorCode } from './permissions.js';

// Rethrows a Host failure as its short code (the screens explain it); anything else goes through unchanged.
const asHostError = (e, stage) => {
  const code = hostErrorCode(e, stage);
  return code ? new Error(code, { cause: e }) : e;
};

// Each role gets its own Product account, so one phone can play both without mixing addresses.
export const HOST_INDEX = { abuelita: 0, nieta: 1 };

/// "remesa.dot", "remesa.dot.li", "remesa.app.dot.li", "remesa.dev-dot.li", "remesa.app.dev-dot.li" -> "remesa.dot".
export function productIdFromHost(hostname) {
  const m = hostname.toLowerCase().match(/^([a-z0-9-]+)\.(?:app\.)?(?:dot|dot\.li|dev-dot\.li)$/);
  return m ? `${m[1]}.dot` : null;
}

const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

export const inHost = () => withTimeout(isInsideContainer().catch(() => false), 3000, false);

/// Connects the role's Product account and asks the Host for PGAS. The Host shows up to three permission prompts.
export async function connectHost(remesa, role) {
  const productId = productIdFromHost(location.hostname);
  if (!productId) throw new Error(`No reconozco el dominio ${location.hostname}`);
  const index = HOST_INDEX[role];
  try {
    const client = await createChainClient({ chains: { assetHub: devnet_asset_hub } });
    const runtime = createContractRuntimeFromClient(client.raw.assetHub, devnet_asset_hub, { at: 'best' });
    const manager = new SignerManager({ dappName: productId, ss58Prefix: 42, hostTimeout: 30_000, maxRetries: 1, persistence: null });
    // Prompt 1: link the account.
    const connected = await manager.connect();
    if (!connected.ok) throw connected.error;
    const account = await manager.getProductAccount(productId, index);
    if (!account.ok) throw account.error;
    const me = account.value;
    const contract = createContract(runtime, remesa, Remesa.abi, { defaultOrigin: me.address, defaultSigner: me.getSigner() });
    // Prompt 2: gas allowance. The Host answers "ok" even when the user says no; the "no" is inside the outcome.
    const gas = await requestResourceAllocation([{ tag: 'SmartContractAllowance', value: { tag: 'Index', value: index } }]);
    const gasProblem = allocationCode(gas, 'gas');
    if (gasProblem) throw new Error(gasProblem);
    return { me, contract, gas: gas.ok ? gas.value[0] : 'NotAvailable' };
  } catch (e) {
    throw asHostError(e, 'connect');
  }
}

// The contract error name (e.g. "UnknownKey") when the SDK decoded it, else the dispatch error type.
const revertName = (e) => e?.decoded?.errorName ?? e?.type ?? e?.message ?? String(e);

/// Simulate first (free, gives the revert reason), then sign on the phone. One signature at a time.
export async function hostSend(h, functionName, args) {
  const fn = h.contract[functionName];
  let sent;
  try {
    const preview = await fn.query(...args, { origin: h.me.address });
    if (!preview.success) throw new Error(revertName(preview.value));
    sent = await fn.tx(...args, { waitFor: 'best-block', timeoutMs: 300_000 });
  } catch (e) {
    throw asHostError(e, 'sign');
  }
  if (!sent.ok) {
    const code = hostErrorCode(sent.error, 'sign');
    throw new Error(code ?? revertName(sent.error), { cause: sent.error });
  }
  if (!sent.value.ok) throw new Error(`${functionName} falló en la cadena`);
  return sent.value.txHash;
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
