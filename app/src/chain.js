// Chain access shared by the browser app, the local demo script and the tests.
import { createPublicClient, createWalletClient, decodeErrorResult, defineChain, http, parseEther, parseUnits, formatUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import contracts from './contracts.json' with { type: 'json' };

export const { MockUSD, Remesa, RemesaInversa } = contracts;
export const RATE_SCALE = 1_000_000n;
export const STATUS = ['None', 'Reserved', 'Assigned', 'Paid', 'Confirmed', 'Disputed', 'Expired'];
export const ROLES = ['abuelita', 'cajeroUS', 'cajeroMX', 'nieta'];

export const TESTNET = {
  rpc: 'https://eth-rpc-testnet.polkadot.io',
  chainId: 420420417,
  explorer: 'https://blockscout-testnet.polkadot.io',
};

// Demo actors' parameters, used by setupDemo.
export const DEMO = {
  referenceRate: 17_000_000n, // 17.00 MXN per USD; the reporter can update it with setReferenceRate
  us: { rate: 995_000n, maxAmount: parseUnits('2000', 18), collateral: parseUnits('5000', 18), bankInfo: 'Chelsea · Zelle: chelsea@remesa.demo' },
  mx: { rate: 16_830_000n, maxAmount: parseUnits('2000', 18), collateral: parseUnits('5000', 18), bankInfo: 'Rubén · Banco MX (SPEI)' },
  nieta: { nickname: 'maria', name: 'María', clabe: '012180001234567899' },
  // MX -> US (RemesaInversa): the MX cashier sells digital USD 1% above the reference; the US cashier pays 0.995 USD
  // by Zelle per digital USD. Same max and collateral as above.
  inv: { mxMarginBps: 100n, usRate: 995_000n, mxBankInfo: 'Rubén · Banco MX (SPEI)', usBankInfo: 'Chelsea · Zelle' },
};

export function connect(cfg) {
  const chain = defineChain({
    id: cfg.chainId,
    name: cfg.chainId === TESTNET.chainId ? 'Polkadot Hub TestNet' : 'Local',
    nativeCurrency: { name: 'PAS', symbol: 'PAS', decimals: 18 },
    rpcUrls: { default: { http: [cfg.rpc] } },
  });
  const transport = http(cfg.rpc, { timeout: 30_000 });
  const pub = createPublicClient({ chain, transport, pollingInterval: 1_000 });
  const accounts = Object.fromEntries(ROLES.map((r) => [r, privateKeyToAccount(cfg.keys[r])]));
  const wallets = Object.fromEntries(ROLES.map((r) => [r, createWalletClient({ chain, transport, account: accounts[r] })]));
  return { cfg, pub, accounts, wallets, addr: Object.fromEntries(ROLES.map((r) => [r, accounts[r].address])) };
}

// Simulate first (free, gives the revert reason), then sign and wait for the block. Gas is never set by hand.
export async function send(c, role, contract, functionName, args = []) {
  // Inside the Polkadot App this role signs with its Product account (see host.js).
  const host = c.host?.[role];
  if (host) {
    if (!['remesa', 'inversa', 'usd'].includes(contract)) throw new Error(`${functionName}: contrato ${contract} no se firma desde la Polkadot App`);
    return host(functionName, args, contract);
  }
  const { address, abi } =
    contract === 'usd'
      ? { address: c.cfg.usd, abi: MockUSD.abi }
      : contract === 'inversa'
        ? { address: c.cfg.inversa, abi: RemesaInversa.abi }
        : { address: c.cfg.remesa, abi: Remesa.abi };
  const { request } = await c.pub.simulateContract({ address, abi, functionName, args, account: c.accounts[role] });
  const hash = await c.wallets[role].writeContract(request);
  const receipt = await c.pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${functionName} reverted (${hash})`);
  return hash;
}

const read = (c, functionName, args = []) => c.pub.readContract({ address: c.cfg.remesa, abi: Remesa.abi, functionName, args });
const readUsd = (c, functionName, args = []) => c.pub.readContract({ address: c.cfg.usd, abi: MockUSD.abi, functionName, args });

const readInv = (c, functionName, args = []) => c.pub.readContract({ address: c.cfg.inversa, abi: RemesaInversa.abi, functionName, args });

// Both remittance contracts share most error names; each name is decoded once.
const ERRORS_ABI = [...Remesa.abi, ...MockUSD.abi, ...RemesaInversa.abi]
  .filter((x) => x.type === 'error')
  .filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i);

/// Contract error name (e.g. "UnknownKey") from a viem error; Ganache only returns the raw selector.
export function errorText(e) {
  for (let x = e; x; x = x.cause) {
    if (x.data?.errorName) return x.data.errorName;
    const hex = typeof x.data === 'string' ? x.data : x.data?.data;
    if (typeof hex === 'string' && hex.length >= 10) {
      try {
        return decodeErrorResult({ abi: ERRORS_ABI, data: hex }).errorName;
      } catch {}
    }
  }
  return e?.shortMessage ?? e?.message ?? String(e);
}

const CASHIER_FIELDS = ['kind', 'registered', 'active', 'rate', 'maxAmount', 'collateral', 'locked', 'withdrawAmount', 'withdrawAt', 'successCount', 'failCount', 'bankInfo'];
const TRANSFER_FIELDS = ['sender', 'recipient', 'cashierUS', 'cashierMX', 'amountUSD', 'usdtAmount', 'amountMXN', 'deadline', 'paidAt', 'createdAt', 'status', 'folio'];
const zip = (fields, values) => Object.fromEntries(fields.map((f, i) => [f, values[i]]));

export async function getCashier(c, address) {
  return zip(CASHIER_FIELDS, await read(c, 'cashiers', [address]));
}

export async function getTransfer(c, id) {
  const t = zip(TRANSFER_FIELDS, await read(c, 'transfers', [id]));
  return { id, ...t, statusName: STATUS[t.status] };
}

export const quote = async (c, amountUSD) => {
  const [us, mx, usdtAmount, amountMXN] = await read(c, 'quote', [amountUSD]);
  return { us, mx, usdtAmount, amountMXN };
};
export const resolveKey = (c, key) => read(c, 'resolveKey', [key]);

/// Profile of an address ({ username, name, description, avatarCid }); empty strings if it has none.
export const getProfile = (c, address) => read(c, 'getProfile', [address]);
// Usernames live in the same key registry as aliases and CLABEs.
export const resolveUsername = resolveKey;

/// What the user types -> a valid-looking username: "María López" -> "maria_lopez".
export const normalizeUsername = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 32);

/// Same rule as Remesa._validUsername. Returns the problem in plain Spanish, or null if valid.
export function usernameProblem(u) {
  if (u.length < 3) return 'Mínimo 3 caracteres';
  if (!/^[a-z]/.test(u)) return 'Debe empezar con una letra';
  if (!/^[a-z][a-z0-9_]{2,31}$/.test(u)) return 'Solo letras, números y _';
  return null;
}

// Every institution that holds accounts in SPEI, from Banco de México's list
// (https://www.banxico.org.mx/cep-scl/listaInstituciones.do, read 2026-12-02, 97 rows). The first 3 digits of a CLABE are
// the last 3 of Banxico's institution code (40012 -> "012" BBVA). Left out: BANXICO, CLS, INDEVAL and CoDi Valida,
// which do not hold people's accounts. Names as people know them; Banxico's own short name where unsure.
const BANKS = {
  '002': 'Banamex', '006': 'Bancomext', '009': 'Banobras', '012': 'BBVA', '014': 'Santander', '019': 'Banjercito',
  '021': 'HSBC', '030': 'BanBajío', '036': 'Inbursa', '042': 'Mifel', '044': 'Scotiabank', '058': 'Banregio',
  '059': 'Invex', '060': 'Bansi', '062': 'Afirme', '072': 'Banorte', '106': 'Bank of America', '108': 'MUFG',
  '110': 'J.P. Morgan', '112': 'Monex', '113': 'Ve por Más', '124': 'Citi México', '127': 'Banco Azteca',
  '128': 'Kapital', '129': 'Barclays', '130': 'Compartamos', '132': 'Multiva', '133': 'Actinver', '135': 'Nafin',
  '136': 'Intercam', '137': 'BanCoppel', '138': 'Ualá', '140': 'Consubanco', '141': 'Volkswagen Bank',
  '145': 'Banco Base', '147': 'Bankaool', '148': 'PagaTodo', '150': 'Banco Inmobiliario', '151': 'Banco Dondé',
  '152': 'Bancrea', '154': 'Banco Covalto', '155': 'ICBC', '156': 'Sabadell', '157': 'Shinhan', '158': 'Mizuho',
  '159': 'Bank of China', '160': 'Banco S3', '166': 'Banco del Bienestar', '167': 'Hey Banco',
  '168': 'Hipotecaria Federal', '170': 'Revolut', '600': 'Monex Casa de Bolsa', '601': 'GBM', '602': 'Masari',
  '605': 'Value', '616': 'Finamex', '617': 'Valmex', '620': 'Profuturo', '631': 'TRF', '634': 'Fincomún',
  '638': 'Nu México', '646': 'STP', '652': 'Credicapital', '653': 'Kuspit', '656': 'Unagra', '659': 'ASP Integra',
  '660': 'Altor', '661': 'Klar', '670': 'Libertad', '677': 'Caja Popular Mexicana', '680': 'Cristóbal Colón',
  '683': 'Caja Telefonistas', '684': 'Transfer', '685': 'FIRA', '688': 'Crediclub', '699': 'Fondeadora',
  '703': 'Tesored', '706': 'Arcus', '710': 'NVIO', '714': 'PPBALANCEMX', '715': 'Cashi', '720': 'MexPago',
  '721': 'albo', '722': 'Mercado Pago', '723': 'Cuenca', '725': 'CoopDesarrollo', '727': 'Transfer Direct',
  '728': 'Spin by OXXO', '729': 'Depósitos y Pagos Digitales', '730': 'Clip', '732': 'Peibo', '734': 'Finco Pay',
  '738': 'Fintoc',
};

/// Bank name for a CLABE (from its first 3 digits), or null if no SPEI institution has that code.
export const bankOf = (clabe) => BANKS[String(clabe ?? '').slice(0, 3)] ?? null;

/// The CLABE's last digit, computed from the other 17 (weights 3, 7, 1).
const clabeCheckDigit = (clabe) => {
  const w = [3, 7, 1];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (Number(clabe[i]) * w[i % 3]) % 10;
  return (10 - (sum % 10)) % 10;
};

/// What is wrong with a CLABE so far, or null if nothing is (yet):
///   'bank'  -> the first 3 digits are not a SPEI institution (checked as soon as there are 3 digits);
///   'short' -> fewer than 18 digits;
///   'check' -> 18 digits but the last one does not match (a digit is wrong, missing or swapped).
export function clabeProblem(clabe) {
  const d = String(clabe ?? '');
  if (!/^\d*$/.test(d)) return 'check';
  if (d.length >= 3 && !bankOf(d)) return 'bank';
  if (d.length < 18) return 'short';
  if (d.length > 18 || clabeCheckDigit(d) !== Number(d[17])) return 'check';
  return null;
}

/// 18 digits, an existing bank and a matching check digit. It cannot tell whether the account is open or whose it is:
/// only a bank can (see README, "Qué es real y qué es simulado").
export const clabeValid = (clabe) => clabeProblem(clabe) === null;

/// What the user typed or pasted ("012 180-00123456789 9") -> just the digits, at most 18.
export const cleanClabe = (text) => String(text ?? '').replace(/\D/g, '').slice(0, 18);

// ---------- debit card (SPEI also deposits to a 16-digit debit card) ----------

/// Luhn check, the standard last digit of every payment card.
function luhnOk(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/// 'short' (fewer than 16 digits), 'check' (16 digits that fail Luhn) or null. Like the CLABE, it cannot tell whether
/// the card is active or whose it is.
export function cardProblem(card) {
  const d = String(card ?? '');
  if (!/^\d*$/.test(d)) return 'check';
  if (d.length < 16) return 'short';
  if (d.length > 16 || !luhnOk(d)) return 'check';
  return null;
}
export const cardValid = (card) => cardProblem(card) === null;
export const cleanCard = (text) => String(text ?? '').replace(/\D/g, '').slice(0, 16);
/// "4152313412345678" -> "4152 3134 1234 5678".
export const showCard = (card) => (String(card ?? '').match(/\d{1,4}/g) ?? []).join(' ');

// ---------- the account a person receives at: a CLABE (18 digits) or a debit card (16) ----------
// Both are stored the same way (encrypted, bankRef); the length tells them apart.
export const accountKind = (acct) => (String(acct ?? '').length === 16 ? 'card' : 'clabe');
export const accountValid = (acct) => (accountKind(acct) === 'card' ? cardValid(acct) : clabeValid(acct));
export const accountLabel = (acct) => (accountKind(acct) === 'card' ? 'Tarjeta de débito' : 'CLABE');
export const showAccount = (acct) => (accountKind(acct) === 'card' ? showCard(acct) : showClabe(acct));
/// Bank name: from a CLABE's first 3 digits. A card number does not say its bank reliably, so null.
export const accountBank = (acct) => (accountKind(acct) === 'card' ? null : bankOf(acct));

/// Digits grouped the way banks print a CLABE: bank, branch, account, check digit -> "012 180 00123456789 9".
export function showClabe(clabe) {
  const d = String(clabe ?? '');
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 17), d.slice(17)].filter(Boolean).join(' ');
}

/// "María López" -> "ML", "maria_mx" -> "MA". For the avatar while there is no photo.
export const initials = (profile) => {
  const words = (profile?.name || profile?.username || '?').replace(/_/g, ' ').trim().split(/\s+/);
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
};
/// "@maria" when the address has a profile, else a short address like "0x32cf…2c1a".
export const displayName = (profile, address) =>
  profile?.username ? `@${profile.username}` : `${address.slice(0, 6)}…${address.slice(-4)}`;
export const bankRefOf = (c, address) => read(c, 'bankRefOf', [address]);
export const bankKey = (c) => read(c, 'bankKey');

// ---------- privacy: the CLABE is encrypted before it touches the chain ----------
// ECDH P-256 + AES-GCM with WebCrypto (browsers and Node 22+). The recipient's app encrypts the CLABE to the
// cashier network's public key (Remesa.bankKey); only cashiers holding the private key (cfg.keys.bank) can read it.
// Blob: "v1.<ephemeral public key>.<iv>.<ciphertext>", base64 parts, ~160 chars (contract limit 256).
const subtle = globalThis.crypto.subtle;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
const aesKey = (priv, pub) => subtle.deriveKey({ name: 'ECDH', public: pub }, priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

/// New key pair for the cashier network: { pub } goes on-chain with setBankKey, { priv } stays with the cashiers.
export async function makeBankKeys() {
  const kp = await subtle.generateKey(ECDH, true, ['deriveKey']);
  return { pub: b64(await subtle.exportKey('raw', kp.publicKey)), priv: JSON.stringify(await subtle.exportKey('jwk', kp.privateKey)) };
}

export async function sealClabe(clabe, bankPub) {
  if (!bankPub) throw new Error('NoBankKey');
  const pub = await subtle.importKey('raw', unb64(bankPub), ECDH, false, []);
  const eph = await subtle.generateKey(ECDH, true, ['deriveKey']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(eph.privateKey, pub), new TextEncoder().encode(clabe));
  return ['v1', b64(await subtle.exportKey('raw', eph.publicKey)), b64(iv), b64(ct)].join('.');
}

// Cache per (key, blob): a result decrypted with one key must never be returned for another key.
const opened = new Map();
/// CLABE from an encrypted blob, or null if this device has no cashier key (or the blob is not ours).
export async function openClabe(blob, bankPriv) {
  if (!blob || !bankPriv) return null;
  const cacheKey = `${bankPriv}|${blob}`;
  if (opened.has(cacheKey)) return opened.get(cacheKey);
  try {
    const [v, ephB64, ivB64, ctB64] = blob.split('.');
    if (v !== 'v1') return null;
    const priv = await subtle.importKey('jwk', JSON.parse(bankPriv), ECDH, false, ['deriveKey']);
    const eph = await subtle.importKey('raw', unb64(ephB64), ECDH, false, []);
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(ivB64) }, await aesKey(priv, eph), unb64(ctB64));
    const clabe = new TextDecoder().decode(pt);
    opened.set(cacheKey, clabe);
    return clabe;
  } catch {
    return null;
  }
}

/// The best cashier of each kind as the contract would pick it (approved, active, highest rate within the allowed
/// band), read from the contract itself. Users' screens use this, so they work on any device: a phone does not hold
/// the demo cashier keys, and c.addr.cajeroUS / cajeroMX there are empty accounts.
/// Returns { us, mx }, each a cashier (with its address) or null when there is none.
export async function readMarket(c, referenceRate, maxSpreadBps) {
  const addrs = await read(c, 'cashierList');
  const rows = await Promise.all(addrs.map(async (a) => ({ address: a, ...(await getCashier(c, a)), approved: await read(c, 'approved', [a]) })));
  const best = (kind) => {
    const ref = kind === 0 ? RATE_SCALE : referenceRate;
    const minRate = (ref * (10_000n - maxSpreadBps)) / 10_000n;
    let out = null;
    for (const k of rows) {
      if (k.kind !== kind || !k.approved || !k.active || k.rate < minRate || k.collateral < k.maxAmount) continue;
      if (!out || k.rate > out.rate) out = k;
    }
    return out;
  };
  return { us: best(0), mx: best(1), byAddress: Object.fromEntries(rows.map((k) => [k.address, k])) };
}

/// Today's rate for users: MXN that 1 USD buys through the best cashiers (0n if a side has none).
export const marketRate = (market) => (market?.us && market?.mx ? (market.us.rate * market.mx.rate) / RATE_SCALE : 0n);

/// Largest amount one transfer can carry with the best cashiers (0n if a side has none).
export const marketMax = (market) =>
  market?.us && market?.mx ? (market.us.maxAmount < market.mx.maxAmount ? market.us.maxAmount : market.mx.maxAmount) : 0n;

/// Everything the three screens need, in one poll.
export async function readState(c, { lastN = 10 } = {}) {
  const [referenceRate, maxSpreadBps, nextId, mxnBalance, bankRef, us, mx, block] = await Promise.all([
    read(c, 'referenceRate'),
    read(c, 'maxSpreadBps'),
    read(c, 'nextId'),
    read(c, 'mxnBalance', [c.addr.nieta]),
    read(c, 'bankRefOf', [c.addr.nieta]),
    getCashier(c, c.addr.cajeroUS),
    getCashier(c, c.addr.cajeroMX),
    c.pub.getBlock(),
  ]);
  const ids = [];
  for (let i = nextId; i > 0n && ids.length < lastN; i--) ids.push(i);
  const [transfers, profileList, market] = await Promise.all([
    Promise.all(ids.map((id) => getTransfer(c, id))),
    Promise.all(ROLES.map((r) => getProfile(c, c.addr[r]))),
    readMarket(c, referenceRate, maxSpreadBps),
  ]);
  const profiles = Object.fromEntries(ROLES.map((r, i) => [r, profileList[i]]));
  // hasBank: the recipient registered bank data. clabe: readable only on a device with the cashier key.
  const clabe = (await openClabe(bankRef, c.cfg.keys?.bank)) ?? '';
  // us / mx: the demo cashiers of this device (cashier screens). market: the cashiers users are served by.
  return { referenceRate, maxSpreadBps, nextId, mxnBalance, hasBank: !!bankRef, bankRef, clabe, us, mx, market, transfers, profiles, now: block.timestamp };
}

export async function readBalances(c) {
  const rows = await Promise.all(
    ROLES.map(async (r) => ({
      role: r,
      address: c.addr[r],
      pas: await c.pub.getBalance({ address: c.addr[r] }),
      usd: await readUsd(c, 'balanceOf', [c.addr[r]]),
    })),
  );
  return rows;
}

/// Tx hash of the event that moved transfer `id` into a state, for receipts and explorer links.
export async function findEventTx(c, eventName, id) {
  const latest = await c.pub.getBlockNumber();
  const fromBlock = latest > 10_000n ? latest - 10_000n : 0n;
  const logs = await c.pub.getContractEvents({ address: c.cfg.remesa, abi: Remesa.abi, eventName, args: { id }, fromBlock });
  return logs.at(-1)?.transactionHash;
}

/// abuelita deploys both contracts, so she is the reporter that approves cashiers.
export async function deployDemo(c, log = console.log) {
  const deploy = async (name, contract, args) => {
    log(`Desplegando ${name}…`);
    const hash = await c.wallets.abuelita.deployContract({ abi: contract.abi, bytecode: contract.bytecode, args });
    const receipt = await c.pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`${name} deploy failed (${hash})`);
    log(`${name}: ${receipt.contractAddress}`);
    return receipt.contractAddress;
  };
  const usd = await deploy('MockUSD', MockUSD, []);
  const remesa = await deploy('Remesa', Remesa, [usd, DEMO.referenceRate, '0x0000000000000000000000000000000000000000']);
  return { usd, remesa };
}

/// Idempotent: registers and funds both cashiers and the recipient's key. Safe to run twice.
export async function setupDemo(c, log = console.log) {
  if (c.cfg.chainId === TESTNET.chainId) {
    // shortcut: abuelita is the only faucet-funded account and tops up the rest; on a fresh testnet run fund her first.
    for (const r of ['cajeroUS', 'cajeroMX', 'nieta']) {
      const bal = await c.pub.getBalance({ address: c.addr[r] });
      if (bal < parseEther('1')) {
        log(`Enviando 2 PAS a ${r}…`);
        const hash = await c.wallets.abuelita.sendTransaction({ to: c.addr[r], value: parseEther('2') });
        await c.pub.waitForTransactionReceipt({ hash });
      }
    }
  }
  for (const [role, p, kind] of [['cajeroUS', DEMO.us, 0], ['cajeroMX', DEMO.mx, 1]]) {
    if (!(await read(c, 'approved', [c.addr[role]]))) {
      log(`Aprobando ${role}…`);
      await send(c, 'abuelita', 'remesa', 'approveCashier', [c.addr[role], true]);
    }
    const cashier = await getCashier(c, c.addr[role]);
    if (!cashier.registered) {
      log(`Registrando ${role}…`);
      await send(c, role, 'remesa', 'registerCashier', [kind, p.rate, p.maxAmount, p.bankInfo]);
    }
    if (cashier.collateral < p.collateral) {
      const missing = p.collateral - cashier.collateral;
      log(`${role}: acuñando y depositando ${formatUnits(missing, 18)} mUSD de garantía…`);
      await send(c, role, 'usd', 'mint', [c.addr[role], missing]);
      await send(c, role, 'usd', 'approve', [c.cfg.remesa, missing]);
      await send(c, role, 'remesa', 'depositCollateral', [missing]);
    }
  }
  // Cashier network key: the public half goes on-chain, the private half stays in this demo's config (cashiers only).
  if (!(await bankKey(c)) || !c.cfg.keys.bank) {
    log('Publicando la llave de cifrado de los cajeros…');
    const k = await makeBankKeys();
    await send(c, 'abuelita', 'remesa', 'setBankKey', [k.pub]);
    c.cfg.keys.bank = k.priv;
  }
  if (c.cfg.inversa) await setupInverse(c, log);
  if ((await resolveKey(c, DEMO.nieta.nickname)) !== c.addr.nieta) {
    log('Registrando a la nieta (CLABE cifrada)…');
    const ref = await sealClabe(DEMO.nieta.clabe, await bankKey(c));
    await send(c, 'nieta', 'remesa', 'setProfile', [DEMO.nieta.nickname, DEMO.nieta.name, '', '', ref]);
  }
  log('Demo lista ✔');
}

/// One pass of the demo cashier robot (banks are simulated): our US cashier confirms the Zelle, our MX cashier does the SPEI.
/// A transfer moves one step per pass; errors on one transfer are logged and the rest still run.
export async function cashierTick(c, log = console.log) {
  const [nextId, block] = await Promise.all([read(c, 'nextId'), c.pub.getBlock()]);
  for (let id = nextId > 20n ? nextId - 19n : 1n; id <= nextId; id++) {
    const t = await getTransfer(c, id);
    if (block.timestamp > t.deadline) continue; // TooLate: expiring or reassigning is left to the screens
    try {
      if (t.statusName === 'Reserved' && t.cashierUS === c.addr.cajeroUS) {
        log(`#${id}: Zelle recibido, confirmando…`);
        await send(c, 'cajeroUS', 'remesa', 'createTransfer', [id]);
      } else if (t.statusName === 'Assigned' && t.cashierMX === c.addr.cajeroMX) {
        const folio = makeFolio();
        log(`#${id}: SPEI enviado, folio ${folio}…`);
        await send(c, 'cajeroMX', 'remesa', 'markPaid', [id, folio]);
      }
    } catch (e) {
      log(`#${id}: ${errorText(e)}`);
    }
  }
  if (c.cfg.inversa) await inverseCashierTick(c, log, block.timestamp);
}

/// Seconds after "Paid" when anyone may release the transfer if the recipient never confirmed (Remesa.AUTO_RELEASE).
export const AUTO_RELEASE_SECONDS = 24n * 60n * 60n;

/// When a paid transfer releases on its own (unix seconds), or null if it is not waiting for that.
export const autoReleaseAt = (t) => (t.statusName === 'Paid' && t.paidAt > 0n ? t.paidAt + AUTO_RELEASE_SECONDS : null);

/// True when the 24 h passed and the contract will accept autoRelease (a Disputed transfer never qualifies).
export const canAutoRelease = (t, now) => {
  const at = autoReleaseAt(t);
  return at !== null && BigInt(now) >= at;
};

/// Releases every transfer the MX cashier was paid for and the recipient left unconfirmed for 24 h, so the
/// cashier's collateral does not stay frozen forever. autoRelease is open to anyone; the MX cashier signs it.
export async function autoReleaseTick(c, log = console.log) {
  const [ids, block] = await Promise.all([read(c, 'movementsOf', [c.addr.cajeroMX]), c.pub.getBlock()]);
  for (const id of new Set(ids)) {
    const t = await getTransfer(c, id);
    if (!canAutoRelease(t, block.timestamp)) continue;
    try {
      log(`#${id}: 24 h sin confirmar, liberando…`);
      await send(c, 'cajeroMX', 'remesa', 'autoRelease', [id]);
    } catch (e) {
      log(`#${id}: ${errorText(e)}`);
    }
  }
  if (!c.cfg.inversa) return;
  // MX -> US: the US cashier is the one waiting for its digital USD.
  for (const id of new Set(await readInv(c, 'movementsOf', [c.addr.cajeroUS]))) {
    const t = await getInverseTransfer(c, id);
    if (!canAutoRelease(t, block.timestamp)) continue;
    try {
      log(`inversa #${id}: 24 h sin confirmar, liberando…`);
      await send(c, 'cajeroUS', 'inversa', 'autoRelease', [id]);
    } catch (e) {
      log(`inversa #${id}: ${errorText(e)}`);
    }
  }
}

/// "remesa:<username>" is what the recipient's QR holds; "remesa:<username>?monto=100" also asks for an amount (USD).
/// Anything else is not ours.
export const QR_PREFIX = 'remesa:';

// ---------- asking for money: QR and payment link ----------
// Both carry only the public @username and, optionally, an amount in USD: never the CLABE.

/// The link opens Iris at "#pagar/<username>[/<amount>]". Through the Polkadot Web gateway (dot.li) when it is
/// shared outside the Polkadot App. POR VERIFICAR: whether the gateway passes the "#…" part to the app.
export const COBRO_LINK = 'https://iris-remesas.dot.li/';

/// Normalizes an amount for a request: "100", "99.50"; '' when empty or not a positive number.
export function cobroAmount(amount) {
  const v = cleanAmount(String(amount ?? ''));
  return v && Number(v) > 0 ? v.replace(/\.$/, '') : '';
}

/// QR text: "remesa:maria" or "remesa:maria?monto=100".
export const cobroQr = (username, amount) => `${QR_PREFIX}${username}${cobroAmount(amount) ? `?monto=${cobroAmount(amount)}` : ''}`;

/// Link: "https://iris-remesas.dot.li/#pagar/maria/100".
export const cobroLink = (username, amount) => `${COBRO_LINK}#pagar/${username}${cobroAmount(amount) ? `/${cobroAmount(amount)}` : ''}`;

/// A QR text, a link or an app route ("pagar/maria/100") -> { key, amount } (amount '' if none); null if not ours.
export function parseCobro(text) {
  const t = String(text ?? '').trim();
  let key = null;
  let amount = '';
  if (t.startsWith(QR_PREFIX)) {
    const [k, query = ''] = t.slice(QR_PREFIX.length).split('?');
    key = k.trim();
    amount = new URLSearchParams(query).get('monto') ?? '';
  } else {
    const m = t.match(/(?:^|#)pagar\/([^/?#\s]+)(?:\/([^/?#\s]+))?/);
    if (m) [, key, amount = ''] = m;
  }
  key = (key ?? '').replace(/^@/, '').toLowerCase();
  if (!key) return null;
  return { key, amount: cobroAmount(decodeURIComponent(amount)) };
}

/// Only the key: what the "Enviar" scanner needs when the QR has no amount.
export const parseRemesaQr = (text) => parseCobro(String(text ?? '').startsWith(QR_PREFIX) ? text : '')?.key ?? null;

/// SPEI "clave de rastreo"-like folio (simulated).
export function makeFolio(date = new Date()) {
  const ymd = date.toISOString().slice(0, 10).replaceAll('-', '');
  const rand = Array.from({ length: 12 }, () => Math.floor(Math.random() * 10)).join('');
  return `SIM${ymd}${rand}`;
}

// Both currencies use "$", so every amount carries its code: "$100.00 USD", "$1,945.68 MXN".
export const fmtUSD = (v) => Number(formatUnits(v, 18)).toLocaleString('en-US', { style: 'currency', currency: 'USD' }) + ' USD';
export const fmtMXN = (v) => Number(formatUnits(v, 18)).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }) + ' MXN';
/// Exact rate with 4 decimals, for cashiers and the setup screen.
export const fmtRate = (v) => (Number(v) / Number(RATE_SCALE)).toFixed(4);
/// Rate as users see it, rounded to 2 decimals like a bank: 19456800n -> "19.46".
export const fmtFx = (v) => (Number(v) / Number(RATE_SCALE)).toFixed(2);

/// How far below the Banxico reference a rate is, in basis points (100 = 1%); 0 if it is at or above it.
export const marginBps = (rate, ref) => (ref > 0n && rate > 0n && rate < ref ? Number(((ref - rate) * 10_000n) / ref) : 0);
/// 104 -> "1.04%".
export const fmtPct = (bps) => `${(bps / 100).toFixed(2)}%`;

/// What a traditional remittance costs (Western Union and similar), in basis points: 5–7% of the amount.
/// Approximate figures from the project document ("Remesa comunitaria US→MX sobre Polkadot", Economía), for comparison only.
export const TRADITIONAL_BPS = [500, 700];

/// Approximate saving against a traditional remittance, in USD wei: [low, high], never negative.
/// totalBps is everything the user gives up here (the cashiers' margin; the fee is 0).
export function savingVsTraditional(amountWei, totalBps) {
  const save = (bps) => (bps > totalBps ? (amountWei * BigInt(bps - totalBps)) / 10_000n : 0n);
  return [save(TRADITIONAL_BPS[0]), save(TRADITIONAL_BPS[1])];
}

/// What the family would get in MXN with a traditional remittance that costs 5–7% (fee plus exchange markup) on
/// today's Banxico reference: [best case, worst case], in MXN wei. A generic range, not any company's price.
export function traditionalMXN(amountWei, referenceRate) {
  const atRef = (amountWei * referenceRate) / RATE_SCALE;
  return TRADITIONAL_BPS.map((bps) => (atRef * BigInt(10_000 - bps)) / 10_000n);
}

// ---------- how long a transfer takes ----------
export const PAY_TTL_SECONDS = 15 * 60; // Remesa.PAY_TTL: the MX cashier's time to deposit
export const SLOW_AFTER_SECONDS = 90; // usually each step takes seconds; past this the screen says it is slow

/// When the transfer's current step started (unix seconds): created for Reserved, assigned for Assigned.
export function stepStartedAt(t) {
  if (t.statusName === 'Reserved') return Number(t.createdAt);
  if (t.statusName === 'Assigned') return Number(t.deadline) - PAY_TTL_SECONDS;
  return null;
}

/// 75 -> "1:15", 3725 -> "1:02:05".
export function fmtElapsed(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// ---------- the amount the sender types ----------
export const MIN_SEND_USD = 1;
const MAX_INT_DIGITS = 7; // up to $9,999,999: far above any cashier's max, so the "max per transfer" message still shows

/// Keeps what the user typed as a plain amount: digits, one dot, at most 2 decimals, no leading zeros, no commas.
/// "1,000.509" -> "1000.50", "00012" -> "12", ".5" -> "0.5", "1.2.3" -> "1.23".
export function cleanAmount(text) {
  const s = String(text ?? '').replace(/[^\d.]/g, '');
  const dot = s.indexOf('.');
  let int = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, '').slice(0, MAX_INT_DIGITS);
  if (dot < 0) return int;
  if (int === '') int = '0';
  return `${int}.${s.slice(dot + 1).replace(/\./g, '').slice(0, 2)}`;
}

/// The clean amount with thousands separators, for the input box: "12500.5" -> "12,500.5" (keeps a trailing dot).
export function showAmount(clean) {
  const [int, dec] = String(clean ?? '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec === undefined ? grouped : `${grouped}.${dec}`;
}
export { parseUnits, formatUnits };

/// Cashier changes the max amount per transfer. The contract only matches cashiers whose collateral covers
/// their max, so if it falls short we top it up first (demo: MockUSD is minted; production: real stablecoins).
/// Whether the network administrator approved this address as a cashier (Remesa.approved).
export const isApprovedCashier = (c, address) => read(c, 'approved', [address]);

export async function setCashierMax(c, role, newMax, log = console.log) {
  const k = await getCashier(c, c.addr[role]);
  if (k.collateral < newMax) {
    const missing = newMax - k.collateral;
    log(`Agregando ${formatUnits(missing, 18)} de garantía…`);
    await send(c, role, 'usd', 'mint', [c.addr[role], missing]);
    await send(c, role, 'usd', 'approve', [c.cfg.remesa, missing]);
    await send(c, role, 'remesa', 'depositCollateral', [missing]);
  }
  log('Publicando el nuevo máximo…');
  return send(c, role, 'remesa', 'setQuote', [k.rate, newMax]);
}

/// Movement history of an address, newest first, as full transfers (each one is a ticket).
export async function getMovements(c, address, { limit = 50 } = {}) {
  const ids = await read(c, 'movementsOf', [address]);
  const recent = [...new Set(ids)].reverse().slice(0, limit); // a reassigned MX cashier may appear twice
  const out = await Promise.all(recent.map((id) => getTransfer(c, id)));
  if (!c.cfg.inversa) return out;
  // MX -> US transfers of the same account (RemesaInversa), merged newest first. If that contract cannot be read,
  // the US -> MX history still shows.
  const inv = await readInv(c, 'movementsOf', [address])
    .then((ids2) => Promise.all([...new Set(ids2)].reverse().slice(0, limit).map((id) => getInverseTransfer(c, id))))
    .catch(() => []);
  return [...out, ...inv].sort((a, b) => Number(b.createdAt - a.createdAt)).slice(0, limit);
}

/// "12" for a US -> MX transfer, "i12" for a MX -> US one: how routes and lists tell them apart.
export const moveKey = (t) => `${t.dir === 'mx2us' ? 'i' : ''}${t.id}`;

// Every on-chain step of a transfer, in order, with the event that proves it.
export const TICKET_STEPS = [
  ['Reserved', 'Reservado'],
  ['Created', 'Zelle confirmado'],
  ['Assigned', 'Cajero MX asignado'],
  ['Paid', 'SPEI enviado'],
  ['Confirmed', 'Recibido'],
  ['Disputed', 'En disputa'],
  ['Expired', 'Caducado'],
];

// The same steps for MX -> US (RemesaInversa): the SPEI comes in first, the Zelle goes out last.
export const INVERSE_TICKET_STEPS = [
  ['Reserved', 'Reservado'],
  ['Created', 'SPEI confirmado'],
  ['Assigned', 'Cajero EE. UU. asignado'],
  ['Paid', 'Zelle enviado'],
  ['Confirmed', 'Recibido'],
  ['Disputed', 'En disputa'],
  ['Expired', 'Caducado'],
];

/// Ticket = the transfer + the block, time and tx hash of each step. Read from events, so it is the public record.
/// inverse: a MX -> US transfer (RemesaInversa). Each step carries its label.
export async function getTicket(c, id, { inverse = false } = {}) {
  const t = inverse ? await getInverseTransfer(c, id) : await getTransfer(c, id);
  const names = inverse ? INVERSE_TICKET_STEPS : TICKET_STEPS;
  const latest = await c.pub.getBlockNumber();
  const fromBlock = latest > 50_000n ? latest - 50_000n : 0n;
  const logs = await c.pub.getContractEvents({
    address: inverse ? c.cfg.inversa : c.cfg.remesa,
    abi: inverse ? RemesaInversa.abi : Remesa.abi,
    args: { id },
    fromBlock,
  });
  const blocks = new Map();
  for (const l of logs) if (!blocks.has(l.blockNumber)) blocks.set(l.blockNumber, c.pub.getBlock({ blockNumber: l.blockNumber }));
  const steps = [];
  for (const l of logs) {
    const label = names.find(([e]) => e === l.eventName)?.[1] ?? (l.eventName === 'Reassigned' ? 'Cajero reasignado' : null);
    if (!label) continue;
    const b = await blocks.get(l.blockNumber);
    steps.push({ event: l.eventName, label, txHash: l.transactionHash, block: l.blockNumber, time: Number(b.timestamp) });
  }
  return { ...t, steps };
}

// ---------- transparency: the network's numbers, read from the contract ----------
// Nothing here is stored by us: every figure is computed from Remesa's public state, so anyone can check it.

export const TRANSPARENCY_LIMIT = 300; // newest transfers read (a production version would index events)

/// Pure: turns transfers and cashiers into the numbers the "Transparencia" screen shows.
/// transfers: getTransfer rows; cashiers: readMarket's byAddress values; referenceRate: MXN per USD (RATE_SCALE).
export function summarizeTransparency({ transfers, cashiers, referenceRate, maxSpreadBps, nextId }) {
  const done = transfers.filter((t) => ['Paid', 'Confirmed'].includes(t.statusName));
  const count = (s) => transfers.filter((t) => t.statusName === s).length;
  const sum = (rows, f) => rows.reduce((a, t) => a + f(t), 0n);
  const usd = sum(done, (t) => t.amountUSD);
  const mxn = sum(done, (t) => t.amountMXN);
  // Saving against a traditional remittance (5–7%), per transfer. The cashier's margin is measured against today's
  // reference but capped at maxSpreadBps: the contract did not let any cashier go past it when the transfer was made
  // (an old transfer at an old, lower rate would otherwise look like a huge margin).
  const saving = done.reduce(
    (acc, t) => {
      const rate = t.amountUSD > 0n ? (t.amountMXN * RATE_SCALE) / t.amountUSD : 0n;
      const margin = Math.min(marginBps(rate, referenceRate), Number(maxSpreadBps));
      const [lo, hi] = savingVsTraditional(t.amountUSD, margin);
      return [acc[0] + lo, acc[1] + hi];
    },
    [0n, 0n],
  );
  const times = done.filter((t) => t.paidAt > 0n && t.createdAt > 0n).map((t) => Number(t.paidAt - t.createdAt));
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  const live = cashiers.filter((k) => k.registered && k.approved && k.active);
  const side = (kind) => {
    const rows = live.filter((k) => k.kind === kind);
    return {
      count: rows.length,
      collateral: sum(rows, (k) => k.collateral),
      locked: sum(rows, (k) => k.locked),
      best: rows.reduce((b, k) => (k.rate > (b?.rate ?? 0n) ? k : b), null),
    };
  };
  const success = cashiers.reduce((a, k) => a + Number(k.successCount), 0);
  const fail = cashiers.reduce((a, k) => a + Number(k.failCount), 0);
  return {
    total: Number(nextId),
    read: transfers.length,
    completed: done.length,
    inProgress: count('Reserved') + count('Assigned'),
    expired: count('Expired'),
    disputed: count('Disputed'),
    usd,
    mxn,
    saving,
    medianSeconds: median,
    us: side(0),
    mx: side(1),
    success,
    fail,
    referenceRate,
    maxSpreadBps: Number(maxSpreadBps),
    floorRate: (referenceRate * (10_000n - BigInt(maxSpreadBps))) / 10_000n,
  };
}

/// Reads the contract and summarizes it (summarizeTransparency). Transfers are read newest first, in small batches.
export async function readTransparency(c, limit = TRANSPARENCY_LIMIT) {
  const [referenceRate, maxSpreadBps, nextId] = await Promise.all([read(c, 'referenceRate'), read(c, 'maxSpreadBps'), read(c, 'nextId')]);
  const ids = [];
  for (let i = nextId; i > 0n && ids.length < limit; i--) ids.push(i);
  const transfers = [];
  for (let i = 0; i < ids.length; i += 25) transfers.push(...(await Promise.all(ids.slice(i, i + 25).map((id) => getTransfer(c, id)))));
  const market = await readMarket(c, referenceRate, maxSpreadBps);
  const out = summarizeTransparency({ transfers, cashiers: Object.values(market.byAddress), referenceRate, maxSpreadBps, nextId });
  out.inverse = c.cfg.inversa ? await readInverseTotals(c, limit).catch(() => null) : null;
  return out;
}

/// Pure: MX -> US totals. Delivered = Paid or Confirmed (the Zelle was sent).
export function summarizeInverse(transfers, total = transfers.length) {
  const done = transfers.filter((t) => ['Paid', 'Confirmed'].includes(t.statusName));
  return {
    total,
    completed: done.length,
    mxn: done.reduce((a, t) => a + t.amountMXN, 0n),
    usd: done.reduce((a, t) => a + t.amountUSD, 0n),
    inProgress: transfers.filter((t) => ['Reserved', 'Assigned'].includes(t.statusName)).length,
  };
}

async function readInverseTotals(c, limit) {
  const nextId = await readInv(c, 'nextId');
  const ids = [];
  for (let i = nextId; i > 0n && ids.length < limit; i--) ids.push(i);
  const transfers = [];
  for (let i = 0; i < ids.length; i += 25) transfers.push(...(await Promise.all(ids.slice(i, i + 25).map((id) => getInverseTransfer(c, id)))));
  return summarizeInverse(transfers, Number(nextId));
}

// ---------- MX -> US (RemesaInversa) ----------
// Someone in Mexico pays pesos by SPEI; someone in the US receives dollars by Zelle. Usernames, the Banxico reference
// and the margin cap come from Remesa. Only when the config has the contract's address (cfg.inversa).

const INVERSE_FIELDS = ['sender', 'recipient', 'cashierMX', 'cashierUS', 'amountMXN', 'usdtAmount', 'amountUSD', 'deadline', 'paidAt', 'createdAt', 'status', 'folio'];

/// One MX -> US transfer, with dir: 'mx2us' so lists and tickets can tell it from a US -> MX one.
export async function getInverseTransfer(c, id) {
  const t = zip(INVERSE_FIELDS, await readInv(c, 'transfers', [id]));
  return { id, dir: 'mx2us', ...t, statusName: STATUS[t.status] };
}

export const getInverseCashier = async (c, address) => zip(CASHIER_FIELDS, await readInv(c, 'cashiers', [address]));

/// What sending amountMXN would give now: { mx, us, usdtAmount, amountUSD } (zero addresses when nobody can serve it).
export async function quoteInverse(c, amountMXN) {
  const [mx, us, usdtAmount, amountUSD] = await readInv(c, 'quote', [amountMXN]);
  return { mx, us, usdtAmount, amountUSD };
}

/// Pure: the best cashier of each side as RemesaInversa picks it (MX: lowest price within reference + cap;
/// US: highest rate within 1 - cap). rows: cashiers with { approved, kind, active, rate, maxAmount, collateral }.
export function bestInverse(rows, referenceRate, maxSpreadBps) {
  const maxMx = (referenceRate * (10_000n + BigInt(maxSpreadBps))) / 10_000n;
  const minUs = (RATE_SCALE * (10_000n - BigInt(maxSpreadBps))) / 10_000n;
  let mx = null;
  let us = null;
  for (const k of rows) {
    if (!k.approved || !k.active || k.collateral < k.maxAmount) continue;
    if (k.kind === 1 && k.rate <= maxMx && (!mx || k.rate < mx.rate)) mx = k;
    if (k.kind === 0 && k.rate >= minUs && (!us || k.rate > us.rate)) us = k;
  }
  return { mx, us };
}

/// MXN that 1 USD (received by Zelle) costs with the best cashiers, scaled by RATE_SCALE; 0n if a side has none.
export const inverseRate = (m) => (m?.mx && m?.us ? (m.mx.rate * RATE_SCALE) / m.us.rate : 0n);

/// Everything the MX -> US screens need: the market, the person's simulated USD balance and their transfers.
export async function readInverse(c, me, { referenceRate, maxSpreadBps }) {
  const addrs = await readInv(c, 'cashierList');
  const rows = await Promise.all(addrs.map(async (a) => ({ address: a, ...(await getInverseCashier(c, a)), approved: await readInv(c, 'approved', [a]) })));
  const market = bestInverse(rows, referenceRate, maxSpreadBps);
  const [usdBalance, ids] = me ? await Promise.all([readInv(c, 'usdBalance', [me]), readInv(c, 'movementsOf', [me])]) : [0n, []];
  const mine = await Promise.all([...new Set(ids)].reverse().slice(0, 30).map((id) => getInverseTransfer(c, id)));
  return { market, rate: inverseRate(market), usdBalance, transfers: mine };
}

/// Idempotent: approves and registers the demo cashiers in RemesaInversa and funds their collateral.
export async function setupInverse(c, log = console.log) {
  const ref = await read(c, 'referenceRate');
  const plan = [
    ['cajeroMX', 1, (ref * (10_000n + DEMO.inv.mxMarginBps)) / 10_000n, DEMO.inv.mxBankInfo],
    ['cajeroUS', 0, DEMO.inv.usRate, DEMO.inv.usBankInfo],
  ];
  for (const [role, kind, rate, info] of plan) {
    if (!(await readInv(c, 'approved', [c.addr[role]]))) {
      log(`Inversa: aprobando ${role}…`);
      await send(c, 'abuelita', 'inversa', 'approveCashier', [c.addr[role], true]);
    }
    const k = await getInverseCashier(c, c.addr[role]);
    if (!k.registered) {
      log(`Inversa: registrando ${role}…`);
      await send(c, role, 'inversa', 'registerCashier', [kind, rate, DEMO.mx.maxAmount, info]);
    }
    const want = DEMO.mx.collateral;
    if (k.collateral < want) {
      const missing = want - k.collateral;
      log(`Inversa: ${role} deposita ${formatUnits(missing, 18)} mUSD de garantía…`);
      await send(c, role, 'usd', 'mint', [c.addr[role], missing]);
      await send(c, role, 'usd', 'approve', [c.cfg.inversa, missing]);
      await send(c, role, 'inversa', 'depositCollateral', [missing]);
    }
  }
}

/// The MX cashier's MX -> US price for a new reference: same margin over it as DEMO.inv (the price bot keeps it).
export const inverseMxRate = (referenceRate, marginBps = DEMO.inv.mxMarginBps) => (referenceRate * (10_000n + BigInt(marginBps))) / 10_000n;

/// The robot for MX -> US: our MX cashier confirms the SPEI, our US cashier pays the Zelle (both simulated).
export async function inverseCashierTick(c, log = console.log, now) {
  now ??= (await c.pub.getBlock()).timestamp;
  const nextId = await readInv(c, 'nextId');
  for (let id = nextId > 20n ? nextId - 19n : 1n; id <= nextId; id++) {
    const t = await getInverseTransfer(c, id);
    if (now > t.deadline) continue;
    try {
      if (t.statusName === 'Reserved' && t.cashierMX === c.addr.cajeroMX) {
        log(`inversa #${id}: SPEI recibido, confirmando…`);
        await send(c, 'cajeroMX', 'inversa', 'createTransfer', [id]);
      } else if (t.statusName === 'Assigned' && t.cashierUS === c.addr.cajeroUS) {
        const folio = makeZelleFolio();
        log(`inversa #${id}: Zelle enviado, confirmación ${folio}…`);
        await send(c, 'cajeroUS', 'inversa', 'markPaid', [id, folio]);
      }
    } catch (e) {
      log(`inversa #${id}: ${errorText(e)}`);
    }
  }
}

/// Zelle-like confirmation number (simulated).
export function makeZelleFolio() {
  return 'ZSIM' + Array.from({ length: 10 }, () => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 34)]).join('');
}
