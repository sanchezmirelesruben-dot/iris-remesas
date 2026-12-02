// "Confirmar envíos con huella o rostro": an extra lock on this device before money is sent, with the phone's own
// fingerprint / face sensor through WebAuthn (a platform authenticator with user verification). It does not
// replace the Polkadot App's signature: it only asks "is it you?" before the transfer is prepared.
// Inside the Polkadot App the Host may also ask its own "Biometrics" device permission first (host.js).
// Whether the Polkadot App's web view allows WebAuthn is POR VERIFICAR; when it does not, the option says so.

const key = (owner) => `iris.bio.${owner}`;

const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

/// True when this device can verify the person with a built-in sensor (fingerprint, face, or the screen lock).
export async function biometricAvailable() {
  try {
    return !!(globalThis.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()));
  } catch {
    return false;
  }
}

export function biometricEnabled(owner) {
  try {
    return !!localStorage.getItem(key(owner));
  } catch {
    return false;
  }
}

/// Registers this device's sensor for this account (one prompt). Throws BioUnavailable / BioCancelled.
export async function enableBiometric(owner, label) {
  if (!(await biometricAvailable())) throw new Error('BioUnavailable');
  let cred;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        challenge: random(32),
        rp: { name: 'Iris' },
        user: { id: new TextEncoder().encode(owner).slice(0, 64), name: label || 'Iris', displayName: label || 'Iris' },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60_000,
      },
    });
  } catch (e) {
    throw new Error(e?.name === 'NotAllowedError' ? 'BioCancelled' : 'BioUnavailable', { cause: e });
  }
  if (!cred) throw new Error('BioCancelled');
  localStorage.setItem(key(owner), toB64u(cred.rawId));
  return true;
}

export function disableBiometric(owner) {
  try {
    localStorage.removeItem(key(owner));
  } catch {}
}

/// Asks for the fingerprint / face. Resolves when it is the person; throws BioFailed otherwise.
/// Not enabled for this account: resolves without asking.
export async function verifyBiometric(owner) {
  let id = null;
  try {
    id = localStorage.getItem(key(owner));
  } catch {}
  if (!id) return;
  try {
    const ok = await navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: fromB64u(id) }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    if (!ok) throw new Error('no credential');
  } catch (e) {
    throw new Error('BioFailed', { cause: e });
  }
}
