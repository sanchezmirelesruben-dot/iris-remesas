import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { getAddress, zeroAddress as ZERO } from 'viem';
import { generatePrivateKey } from 'viem/accounts';
import * as ch from './chain.js';
import * as photo from './photo.js';
import * as receipt from './receipt.js';
import * as rec from './recurring.js';
import * as bio from './biometric.js';
import { monthlySummary } from './summary.js';
import { LANGS, savedLang, setLang, tr } from './i18n.js';
import { RECONNECT_CODES } from './permissions.js';
import { THEMES, applyTheme, saveTheme, savedTheme } from './theme.js';

// ---------- config: local chain (npm run demo) or Polkadot testnet ----------

const LS = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};

function testnetKeys() {
  // Testnet-only demo accounts generated in this browser. Never put real funds here.
  let keys = LS.get('remesa.keys');
  if (!keys) {
    keys = Object.fromEntries(ch.ROLES.map((r) => [r, generatePrivateKey()]));
    LS.set('remesa.keys', keys);
  }
  return keys;
}

// Vite serves index.html when a file is missing, so json() throws and we get null.
const fetchJson = (path) =>
  fetch(path, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

async function loadConfig() {
  // The local chain only exists on the dev machine; a published build is always testnet.
  if (import.meta.env.DEV && LS.get('remesa.mode') !== 'testnet') {
    const local = await fetchJson('./local.json');
    if (local) return local;
  }
  // Addresses ship in the build (public/testnet.json) because the phone has no Preparar tab; Preparar can override them.
  const t = LS.get('remesa.testnet') ?? (await fetchJson('./testnet.json')) ?? {};
  return { mode: 'testnet', ...ch.TESTNET, usd: t.usd ?? '', remesa: t.remesa ?? '', inversa: t.inversa ?? '', keys: testnetKeys() };
}

const GENERIC_ERROR_ES = 'Algo falló con la conexión y no se completó. Revisa tus movimientos e inténtalo de nuevo.';

const ERROR_ES = {
  UnknownKey: 'Esa clave no está registrada.',
  NoCashierAvailable: 'No hay cajero disponible con garantía suficiente.',
  TooManyReservations: 'Tienes demasiadas reservas abiertas. Espera a que caduquen.',
  TooLate: 'Se acabó el tiempo para este paso.',
  TooManyAccounts: 'Ya tienes el máximo de cuentas en este dispositivo.',
  BioFailed: 'No pudimos confirmar que eres tú con tu huella o rostro. El envío no se hizo: inténtalo de nuevo, o desactívalo en Perfil → Seguridad.',
  BioUnavailable: 'Este teléfono no permite usar la huella o el rostro aquí.',
  BioCancelled: 'Cancelaste la huella o el rostro. No se activó.',
  TooEarly: 'Todavía no se puede: falta tiempo.',
  NotAllowed: 'Esta cuenta no puede hacer este paso.',
  BadStatus: 'El envío ya cambió de estado.',
  InsufficientFree: 'No hay garantía libre suficiente.',
  NotApproved: 'Esta cuenta no está aprobada como cajero.',
  NotReporter: 'Solo la cuenta que desplegó el contrato puede hacer esto.',
  UsernameTaken: 'Ese nombre de usuario ya está ocupado.',
  InvalidProfile: 'Revisa tu usuario: 3 a 32 letras, números o _, empezando con letra.',
  InvalidKey: 'Los datos bancarios cifrados no son válidos.',
  NoBankKey: 'El operador aún no publica la llave de cifrado. Abre ⚙ → Preparar la demo.',
  BulletinNotAllowed: 'La Polkadot App no dio permiso para guardar tu foto. Puedes intentarlo de nuevo o seguir sin foto.',
  BulletinUnavailable: 'No se pudo guardar tu foto en este momento. Inténtalo de nuevo o sigue sin foto.',
  PhotoUnreadable: 'No se pudo leer esa imagen. Prueba con otra foto (JPG o PNG).',
  // Polkadot App permissions (permissions.js)
  HostConnectRejected: 'No aceptaste conectar tu cuenta. Iris la necesita para enviar o recibir; no ve tus llaves ni tu saldo. Toca de nuevo para reintentar.',
  HostSignedOut: 'Tu Polkadot App no tiene una sesión iniciada. Inicia sesión en la app y vuelve a entrar.',
  HostNoAccount: 'No encontramos tu cuenta en la Polkadot App. Crea o abre tu cuenta y vuelve a intentarlo.',
  GasRejected: 'No aceptaste el permiso de gas. Sin él la red no puede procesar tus movimientos. Vuelve a intentarlo y acéptalo.',
  GasRejectedOnConnect: 'Tu cuenta quedó conectada, pero rechazaste el permiso de gas. Cuando hagas un movimiento te lo volveremos a pedir.',
  NoGas: 'Tu cuenta no tiene gas (PGAS) suficiente. Vuelve a intentarlo y acepta el permiso de gas.',
  TxPipeline: 'La Polkadot App no aceptó la firma. No se movió nada de dinero; intenta de nuevo.',
  HostSession: 'La sesión de firma se desfasó. Vuelve a entrar y repite el movimiento; no se movió nada de dinero.',
  SignRejected: 'Cancelaste la firma. No se movió nada de dinero; puedes intentarlo de nuevo.',
  SignFailed: 'La Polkadot App no pudo firmar. No se movió nada de dinero; intenta de nuevo.',
  HostTimeout: 'La Polkadot App tardó demasiado en responder. Revisa si quedó un aviso abierto y vuelve a intentarlo.',
  HostDisconnected: 'Se perdió la conexión con la Polkadot App. Vuelve a entrar para reconectar.',
  AllowanceExpired: 'Tu permiso de la Polkadot App venció. Vuelve a entrar para pedirlo de nuevo.',
};

const ROLE_ES = { abuelita: 'Abuelita (EE. UU.)', cajeroUS: 'Chelsea · cajera US', cajeroMX: 'Rubén · cajero MX', nieta: 'Nieta (México)' };
// Home screen switch: just the country of each account.
const HOME_ROLE_ES = { abuelita: 'EE. UU.', nieta: 'México' };
// Account switch in Perfil and Movimientos: the same country labels, plus the two cashier accounts.
const ACCOUNT_ES = { ...HOME_ROLE_ES, cajeroUS: 'Cajero EE. UU.', cajeroMX: 'Cajero México' };
const ACCOUNT_ORDER = ['abuelita', 'nieta', 'cajeroUS', 'cajeroMX'];
const byAccountOrder = (roles) => [...roles].sort((a, b) => ACCOUNT_ORDER.indexOf(a) - ACCOUNT_ORDER.indexOf(b));
// Opens on the account picked in Inicio; picking a user account here also changes Inicio.
const firstRole = (roles) => (roles.includes(homeRole) ? homeRole : roles[0]);
const pickRole = (r) => {
  if (HOME_ROLE_ES[r]) homeRole = r;
};
const STATUS_ES = {
  Reserved: 'Reservado',
  Assigned: 'Asignado a cajero MX',
  Paid: 'SPEI enviado',
  Confirmed: 'Confirmado',
  Disputed: 'En disputa (congelado)',
  Expired: 'Caducado',
};

// Both directions in one history: a MX -> US transfer (RemesaInversa) has dir 'mx2us'. The sender pays in MXN and
// the recipient gets USD, the other way around from US -> MX.
const isInv = (t) => t?.dir === 'mx2us';
/// What the sender paid, in its currency.
const paidText = (t) => (isInv(t) ? ch.fmtMXN(t.amountMXN) : ch.fmtUSD(t.amountUSD));
/// What the recipient gets, in its currency ('—' until it is known).
const gotText = (t) => (isInv(t) ? (t.amountUSD ? ch.fmtUSD(t.amountUSD) : '—') : t.amountMXN ? ch.fmtMXN(t.amountMXN) : '—');
const statusEs = (t) => (isInv(t) ? INV_STATUS_ES : STATUS_ES)[t.statusName] ?? t.statusName;

// The user's own CLABE, for their screens only. On-chain it is encrypted (only cashiers can read it), so the app
// keeps a copy on this device when the user types it; the demo browser can also decrypt it with the cashier key.
const myClabeKey = (address) => `remesa.myclabe.${address}`;
const myClabe = (ctx, role) => (role === 'nieta' && ctx.state.clabe) || LS.get(myClabeKey(ctx.c.addr[role])) || '';
/// "CLABE •••• 7899 · BBVA" or "Tarjeta de débito •••• 5678": the receiving account, hidden but recognizable.
const maskClabe = (acct) => `${ch.accountLabel(acct)} •••• ${acct.slice(-4)}${ch.accountBank(acct) ? ` · ${ch.accountBank(acct)}` : ''}`;

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const mmss = (s) => (s <= 0 ? '00:00' : `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN_BUSY_MS = 1400; // shortest time the movement loading screen is on screen (about one lap of the chomper)
const parseAmount = (s) => {
  try {
    const v = ch.parseUnits(s || '0', 18);
    return v > 0n ? v : null;
  } catch {
    return null;
  }
};

// ---------- app shell ----------

// Customer navigation, like a banking app: [route, label, short label for the phone bar, icon].
const TABS = [
  ['inicio', 'Inicio', 'Inicio', 'home'],
  ['enviar', 'Enviar', 'Enviar', 'send'],
  ['recibido', 'Recibir', 'Recibir', 'receive'],
  ['movimientos', 'Movimientos', 'Movs.', 'list'],
  ['perfil', 'Perfil', 'Perfil', 'user'],
];
// Operator screens (demo split, cashiers, setup) live in the ⚙ menu, out of the customer's way.
const OPS = [
  ['demo', 'Demo en pantalla dividida'],
  ['cajeroUS', 'Cajera US (Zelle)'],
  ['cajeroMX', 'Cajero MX (SPEI)'],
  ['preparar', 'Preparar la demo'],
];
const PAGES = new Set([...TABS.map(([k]) => k), ...OPS.map(([k]) => k), 'contactos', 'avisos', 'ayuda', 'transparencia', 'eeuu', 'programados', 'cajero']);
// Recipient picked on the home screen ("Envía de nuevo"); Enviar reads it once when it opens.
let pendingRecipient = null;
// Amount (USD) asked by a payment request ("#pagar/maria/100" or a QR with "?monto="); Enviar reads it once.
let pendingAmount = null;
// The open payment request, shown on the start screen of the Polkadot App until the person signs in.
let pendingCobro = null;
// Account chosen on the start menu ("Enviar dinero" -> EE. UU., "Recibir dinero" -> México).
let homeRole = 'abuelita';
// Polkadot App: which demo role each screen signs as, and back. "enviar/perfil" keeps the role of "enviar".
const HOST_ROLE_OF = { enviar: 'abuelita', recibido: 'nieta' };
const HOST_PAGE = { abuelita: 'enviar', nieta: 'recibido' };

// Inside the Polkadot App: which of the person's Product accounts (derivation index) this device uses, and which ones it
// has used. Only indices live here; usernames are read from the contract.
const ACCOUNTS_KEY = 'iris.accounts';
const MAX_ACCOUNTS = 10;
function readAccounts() {
  const a = LS.get(ACCOUNTS_KEY);
  const list = Array.isArray(a?.list) ? a.list.filter((i) => Number.isInteger(i) && i >= 0 && i < MAX_ACCOUNTS) : [];
  const current = Number.isInteger(a?.current) && a.current >= 0 && a.current < MAX_ACCOUNTS ? a.current : 0;
  const previous = Number.isInteger(a?.previous) && a.previous >= 0 && a.previous < MAX_ACCOUNTS ? a.previous : null;
  return { current, previous, list: [...new Set([0, current, ...list])].sort((x, y) => x - y) };
}

// ---------- navigation history (back button and phone back gesture) ----------
// Every history entry of this visit is tagged with its position (idx). Entry 0 is a guard placed before the first
// screen: when the phone's back gesture reaches it, we stay in the app and ask "¿Salir de la app?" instead of leaving
// silently. Links and location.hash create untagged entries, which get the next idx.
const NAV_KEY = 'iris.nav';
let navDir = 'fwd';
const navTag = (idx, extra) => ({ iris: 1, idx, ...extra });
// Scroll position of each history entry, so "back" returns to the same spot of the previous screen.
const scrollAt = new Map();
let restoreScroll = null; // y to restore after the screen we go back to renders; null = go to the top

/// After a screen change: back -> the saved position, forward -> the top. Two frames, so the screen (and a list
/// shown from the cache) has its height before we scroll.
function applyScroll() {
  const y = restoreScroll ?? 0;
  restoreScroll = null;
  requestAnimationFrame(() => requestAnimationFrame(() => scrollTo({ top: y, behavior: 'instant' })));
}

function useAppHistory(setRoute, onBackAtStart) {
  const pos = useRef(1);
  const first = useRef(location.hash.slice(1)); // route of the first screen (idx 1), to return to it from the guard
  const onStart = useRef(onBackAtStart);
  onStart.current = onBackAtStart;

  useEffect(() => {
    const here = () => location.hash.slice(1);
    const saveIdx = () => {
      try {
        sessionStorage.setItem(NAV_KEY, String(pos.current));
      } catch {}
    };
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; // we restore it ourselves, after render
    if (history.state?.iris && !history.state.guard) {
      pos.current = history.state.idx; // reload: keep the position we had
    } else {
      // Fresh visit: guard at idx 0, then the first screen at idx 1 (same URL).
      history.replaceState(navTag(0, { guard: true }), '');
      history.pushState(navTag(1), '', location.href);
      pos.current = 1;
    }
    saveIdx();

    // Leaving the current entry: remember where the user was on it.
    const leaving = () => scrollAt.set(pos.current, scrollY);
    const sync = () => {
      const st = history.state;
      // A hash change fires popstate AND hashchange. The second one finds the entry already handled (same idx):
      // reacting again used to flip a "back" into a "forward" slide.
      if (st?.iris && !st.guard && st.idx === pos.current) return setRoute(here());
      if (st?.iris && st.guard) {
        // Backed out of the first screen: return to it and offer to exit.
        history.pushState(navTag(1), '', `#${first.current}`);
        pos.current = 1;
        onStart.current();
      } else if (st?.iris) {
        leaving();
        navDir = st.idx < pos.current ? 'back' : 'fwd';
        restoreScroll = scrollAt.get(st.idx) ?? null;
        pos.current = st.idx; // back/forward inside the app
        if (pos.current === 1) first.current = here();
      } else {
        leaving();
        navDir = 'fwd';
        restoreScroll = null;
        pos.current += 1; // new screen opened by a link
        history.replaceState(navTag(pos.current), '');
      }
      saveIdx();
      setRoute(here());
    };
    addEventListener('popstate', sync);
    addEventListener('hashchange', sync);
    return () => {
      removeEventListener('popstate', sync);
      removeEventListener('hashchange', sync);
    };
  }, [setRoute]);

  return {
    canGoBack: () => pos.current > 1,
    /// Show another screen in place of the current one (no new history entry). dir 'back' slides it in from the left.
    replace: (r, dir = 'fwd') => {
      navDir = dir;
      restoreScroll = null;
      history.replaceState(navTag(pos.current), '', `#${r}`);
      if (pos.current === 1) first.current = r;
      setRoute(r);
    },
    /// Leave the app: try to close the window, else step back past the guard (to wherever the user came from).
    leave: () => {
      try {
        window.close();
      } catch {}
      setTimeout(() => history.go(-(pos.current + 1)), 60);
    },
  };
}

/// "¿Salir de la app?" bottom sheet, shown by the back button on the first screen or by "Salir de la app".
function ExitDialog({ onExit, onStay }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onStay();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onStay]);
  return (
    <div className="sheet-backdrop" onClick={onStay}>
      <div className="sheet" role="alertdialog" aria-modal="true" aria-labelledby="exit-title" onClick={(e) => e.stopPropagation()}>
        <span className="sheet-handle" aria-hidden="true" />
        <img src={`${import.meta.env.BASE_URL}iris-mark.png`} alt="" className="sheet-mark" />
        <h2 id="exit-title">¿Salir de Iris?</h2>
        <p className="muted">Tus envíos y movimientos quedan guardados en la blockchain. Puedes volver cuando quieras.</p>
        <div className="sheet-actions">
          <button type="button" className="danger-solid" onClick={onExit}>
            Salir de la app
          </button>
          <button type="button" autoFocus onClick={onStay}>
            Quedarme
          </button>
        </div>
      </div>
    </div>
  );
}

/// Shown after "Salir" when the browser does not let a page close itself (only script-opened windows can).
function Goodbye({ onBack }) {
  return (
    <div className="goodbye">
      <img src={`${import.meta.env.BASE_URL}iris-mark.png`} alt="" className="welcome-mark" />
      <h1>Saliste de Iris</h1>
      <p className="muted">Tu sesión se cerró en este dispositivo. Ya puedes cerrar esta ventana.</p>
      <button type="button" className="primary" onClick={onBack}>
        Volver a entrar
      </button>
    </div>
  );
}

export default function App() {
  const [cfg, setCfg] = useState(null);
  const [route, setRoute] = useState(location.hash.slice(1));
  const [exitAsk, setExitAsk] = useState(false);
  const [exited, setExited] = useState(false);
  const nav = useAppHistory(setRoute, () => setExitAsk(true));
  useEffect(applyScroll, [route]);
  const [state, setState] = useState(null);
  const [readError, setReadError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [toast, setToast] = useState(null);
  const [info, setInfo] = useState(null); // good news bar, e.g. "Cerraste sesión"
  const [tick, setTick] = useState(0);
  const [clock, setClock] = useState(Date.now() / 1000);
  const offset = useRef(-Infinity);
  // undefined: checking; null: normal browser (demo keys); { conns: { role: { h, hostSend } } }: inside the Polkadot App.
  // Connections are kept per role, so going back to the home screen and in again does not ask for permissions twice.
  const [host, setHost] = useState(undefined);

  useEffect(() => {
    loadConfig().then(setCfg);
    // Loaded on demand so a broken SDK never takes down the browser demo.
    import('./host.js')
      .then((m) => m.inHost())
      .then((inside) => setHost(inside ? { conns: {} } : null))
      .catch(() => setHost(null));
    const t = setInterval(() => setClock(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);

  // The profile of the signed-in account, so the start screen shows "@ruben" and the photo, not only an address.
  const sessionAddr = host?.conns?.abuelita ? getAddress(host.conns.abuelita.h.me.h160Address) : null;
  const [sessionProfile, setSessionProfile] = useState(null);
  useEffect(() => {
    if (!sessionAddr || !cfg) return setSessionProfile(null);
    let alive = true;
    ch.getProfile(ch.connect(cfg), sessionAddr)
      .then((p) => alive && setSessionProfile(p))
      .catch(() => alive && setSessionProfile(null));
    return () => {
      alive = false;
    };
  }, [sessionAddr, cfg, tick]);

  // A payment link ("#pagar/maria/100"): remember who and how much, and open the send form with them filled in.
  // Inside the Polkadot App the person signs in first, on the start screen, which shows the request.
  useEffect(() => {
    if (host === undefined || !route.startsWith('pagar/')) return;
    const r = ch.parseCobro(route);
    if (r) {
      pendingRecipient = r.key;
      pendingAmount = r.amount || null;
      pendingCobro = r;
    }
    nav.replace(host ? (host.conns.abuelita ? `${HOST_PAGE.abuelita}/accion` : '') : 'enviar');
  }, [route, host]);

  const ready = !!(cfg?.usd && cfg?.remesa);
  // Inside the Polkadot App the screen decides the role: #enviar -> abuelita, #recibido -> nieta, anything else -> home.
  const hostRole = host ? HOST_ROLE_OF[route.split('/')[0]] : undefined;
  const active = hostRole && host.conns[hostRole];
  const c = useMemo(() => {
    if (!cfg) return null;
    const base = ch.connect(cfg);
    if (!active) return base;
    // The phone's one Product account plays both user roles (sends as "abuelita", receives as "nieta"); the cashiers
    // keep their demo keys.
    const { h, hostSend } = active;
    // The SDK gives a lowercase h160; viem reads checksummed addresses, and the screens compare them with ===.
    const me = getAddress(h.me.h160Address);
    const sign = (fn, args, target) => hostSend(h, fn, args, target);
    // The same account is also the person's cashier (Modo cajero): a phone has no demo cashier keys, so the cashier
    // screens act on it.
    return {
      ...base,
      addr: { ...base.addr, abuelita: me, nieta: me, cajeroUS: me, cajeroMX: me },
      host: { abuelita: sign, nieta: sign, cajeroUS: sign, cajeroMX: sign },
    };
  }, [cfg, hostRole, active]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // The screens react to on-chain state changes; one poll feeds all of them.
  useEffect(() => {
    if (!c || !ready) return;
    let alive = true;
    let timer;
    const poll = async () => {
      try {
        const s = await ch.readState(c);
        if (!alive) return;
        offset.current = Math.max(offset.current, Number(s.now) - Date.now() / 1000);
        setState(s);
        setReadError(null);
      } catch (e) {
        if (alive) setReadError(ch.errorText(e));
      }
      if (alive) timer = setTimeout(poll, 2000);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [c, ready, tick]);

  // One signature at a time: a second tx from the same account would clash on the nonce.
  const run = async (label, fn) => {
    if (busy) return;
    setBusy(label);
    setToast(null);
    const shownAt = Date.now();
    try {
      // Let the loading screen paint and the chomper start before the signing work takes the main thread.
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)));
      return await fn();
    } catch (e) {
      const name = ch.errorText(e);
      // Raw technical text (e.g. a Host or RPC message) is not shown to people: a plain message instead, details in
      // the console for us.
      if (!ERROR_ES[name]) console.error(label, e);
      setToast(ERROR_ES[name] ?? (name.length > 80 || /[:{}[\]]/.test(name) ? GENERIC_ERROR_ES : name));
      // The Polkadot App link is gone (disconnected, signed out, permission expired): back to the entry screen,
      // where tapping an option connects again and asks only for what is missing.
      if (host && RECONNECT_CODES.has(name)) setHost({ conns: {} });
    } finally {
      // The loading screen stays at least MIN_BUSY_MS: on a fast chain a movement takes a few milliseconds and the
      // screen would only flash, with the chomper frozen. Slow movements are not delayed.
      const left = MIN_BUSY_MS - (Date.now() - shownAt);
      if (left > 0) await sleep(left);
      setBusy(null);
      refresh();
    }
  };

  if (!cfg || host === undefined) return <div className="loading"><Loader big label="Cargando…" /></div>;

  // Start menu: the welcome screen (inside the Polkadot App it is the screen before connecting).
  const start = host ? '' : 'bienvenida';
  const go = (r) => {
    location.hash = r;
  };
  // Back = the previous screen of this visit. With nothing before, go to the start menu; at the start menu, offer to exit.
  const goBack = () => {
    if (nav.canGoBack()) return history.back();
    const atStart = host ? !active : route === '' || route === 'bienvenida';
    if (atStart) return setExitAsk(true);
    nav.replace(start, 'back');
  };
  // Ends the link with the Polkadot App on this device: the next entry connects again.
  const disconnect = () => {
    if (!host) return;
    try {
      Object.values(host.conns)[0]?.h.manager?.destroy?.();
    } catch {}
    setHost({ conns: {} });
  };
  const exitApp = async () => {
    setExitAsk(false);
    disconnect();
    // No way to close the app from inside: a browser tab cannot be closed by a page it did not open, and the Polkadot
    // App SDK has no "close" call. navigateTo("https://search.dot") was tried on 2026-12-02: the Host navigated, but
    // that name does not exist on devnet ("Not Found"). So the goodbye screen stays.
    setExited(true);
    nav.leave();
  };
  /// "Cerrar sesión": disconnects and goes back to the start screen. wipe also deletes what this device keeps for
  /// that account (contacts, the copy of the CLABE, seen notices). Nothing on the blockchain changes.
  const logout = ({ wipe, address }) => {
    if (wipe && address) forgetDevice(address);
    disconnect();
    setToast(null);
    setInfo(wipe ? 'Cerraste sesión y borramos tus datos de este dispositivo.' : 'Cerraste sesión. Tus datos siguen protegidos.');
    setTimeout(() => setInfo(null), 5000);
    nav.replace(start);
  };
  const reenter = () => {
    setExited(false);
    nav.replace(start);
  };
  const exitLayer = (
    <>
      {exitAsk && <ExitDialog onExit={exitApp} onStay={() => setExitAsk(false)} />}
      {exited && <Goodbye onBack={reenter} />}
    </>
  );

  const infoBar = info && (
    <div className="bar info with-icon" role="status" onClick={() => setInfo(null)}>
      <Icon name="shield" size={18} /> {info}
    </div>
  );

  // One account for sending and receiving: connected once, both sections use it without asking again.
  const keepConn = (m, h) => {
    const conn = { h, hostSend: m.hostSend };
    setHost({ conns: { abuelita: conn, nieta: conn } });
    // Connected either way; a "no" to gas only gets a warning (it is asked again when a movement needs it).
    if (h.gas === 'Rejected') setToast(ERROR_ES.GasRejectedOnConnect);
  };
  /// Seen on a phone (2026-12-02): after "Agregar otra cuenta" the person went back without signing the new account
  /// up, and from then on every sign-in opened that empty account instead of theirs. So: if the account in use has
  /// no @username and another account of this device has one, go back to it (the previous one first). Not when the
  /// person is on the sign-up form on purpose.
  const registeredOrBack = async (m, h) => {
    const base = ch.connect(cfg);
    const mine = await ch.getProfile(base, getAddress(h.me.h160Address)).catch(() => null);
    if (!mine || mine.username) return h; // signed up (or cannot tell right now): keep it
    const a = readAccounts();
    for (const i of new Set([a.previous, ...a.list].filter((i) => Number.isInteger(i) && i !== h.index))) {
      const p = await ch.getProfile(base, getAddress(await m.productAddress(h, i))).catch(() => null);
      if (!p?.username) continue;
      LS.set(ACCOUNTS_KEY, { ...a, current: i, previous: null });
      return m.connectIndex(h, i);
    }
    return h;
  };
  /// Signs in (if needed) and opens `target`: the role's home by default, or the sign-up form for "Crear cuenta".
  const connectRole = (role, target = HOST_PAGE[role]) =>
    run('Iniciando sesión con la Polkadot App', async () => {
      setInfo(null);
      if (pendingCobro && target === HOST_PAGE[role]) target = `${HOST_PAGE.abuelita}/accion`; // pay the request
      const m = await import('./host.js');
      const had = host.conns[role]?.h;
      let h = had ?? (await m.connectHost(cfg.remesa, readAccounts().current, cfg.inversa, cfg.usd));
      if (!target.endsWith('/crear')) h = await registeredOrBack(m, h);
      if (h !== had) {
        keepConn(m, h);
        moveCache.clear();
      }
      go(target);
    });
  /// The accounts this device has used, with their @username (null: not signed up yet). Needs a connection.
  const listAccounts = async () => {
    const h = host?.conns.abuelita?.h;
    if (!h) return [];
    const m = await import('./host.js');
    const base = ch.connect(cfg);
    return Promise.all(
      readAccounts().list.map(async (index) => {
        const address = getAddress(await m.productAddress(h, index));
        const p = await ch.getProfile(base, address).catch(() => null);
        return { index, address, username: p?.username || null, profile: p, current: index === h.index };
      }),
    );
  };
  /// Moves this device to another of the person's accounts and opens `target`.
  const switchAccount = (index, target = HOST_PAGE.abuelita) =>
    run('Cambiando de cuenta', async () => {
      setInfo(null);
      const m = await import('./host.js');
      const h = host.conns.abuelita?.h ?? (await m.connectHost(cfg.remesa, readAccounts().current, cfg.inversa, cfg.usd));
      const next = index === h.index ? h : await m.connectIndex(h, index);
      const a = readAccounts();
      LS.set(ACCOUNTS_KEY, { current: index, previous: null, list: [...new Set([...a.list, index])] });
      keepConn(m, next);
      moveCache.clear();
      go(target);
    });
  /// "Crear otra cuenta": the next account index with no profile yet. Indices found with a profile (e.g. the old
  /// receiving account, index 1) are added to the list so the person can switch to them.
  const addAccount = () =>
    run('Preparando tu cuenta nueva', async () => {
      setInfo(null);
      const m = await import('./host.js');
      const h = host.conns.abuelita?.h ?? (await m.connectHost(cfg.remesa, readAccounts().current, cfg.inversa, cfg.usd));
      const base = ch.connect(cfg);
      const a = readAccounts();
      const known = new Set(a.list);
      // The first account with no @username, known or not: an account created before and left without signing up
      // is used again instead of making one more.
      let free = null;
      for (let i = 0; i < MAX_ACCOUNTS && free === null; i++) {
        const p = await ch.getProfile(base, getAddress(await m.productAddress(h, i)));
        if (p.username) known.add(i);
        else free = i;
      }
      if (free === null) throw new Error('TooManyAccounts');
      const next = free === h.index ? h : await m.connectIndex(h, free);
      LS.set(ACCOUNTS_KEY, { current: free, previous: free === h.index ? a.previous : h.index, list: [...known, free] });
      keepConn(m, next);
      moveCache.clear();
      go(`${HOST_PAGE.abuelita}/crear`);
    });

  if (host && !active)
    return (
      <div className="app">
        {toast && (
          <div className="bar error with-icon">
            <Icon name="alert" size={18} /> {toast}
          </div>
        )}
        {infoBar}
        {busy && <BusyOverlay title={busy} hint="Acepta los permisos que te pida la Polkadot App." />}
        {exitLayer}
        <HostHome
          state={state}
          busy={busy}
          ready={ready}
          session={host.conns.abuelita ? getAddress(host.conns.abuelita.h.me.h160Address) : null}
          request={pendingCobro}
          onPick={connectRole}
          onLogin={() => connectRole('abuelita')}
          onCreate={() => connectRole('abuelita', `${HOST_PAGE.abuelita}/crear`)}
          onAdd={addAccount}
          profile={sessionProfile}
          accounts={{ list: listAccounts, add: addAccount, switchTo: switchAccount }}
          onLogout={() => logout({ wipe: false })}
          onDemo={() => setHost(null)}
          onExit={() => setExitAsk(true)}
        />
      </div>
    );

  const now = clock + (Number.isFinite(offset.current) ? offset.current : 0);
  const ctx = {
    c,
    cfg,
    state,
    busy,
    run,
    now,
    refresh,
    logout,
    inHost: !!host,
    // Inside the Polkadot App: more than one account per person (null in the browser demo).
    accounts: host ? { list: listAccounts, add: addAccount, switchTo: switchAccount } : null,
    /// Good-news bar for a few seconds (e.g. "Tu cuenta está lista").
    notify: (msg) => {
      setInfo(msg);
      setTimeout(() => setInfo(null), 5000);
    },
    txUrl: (h) => (cfg.explorer ? `${cfg.explorer}/tx/${h}` : null),
  };
  const hostPage = active ? route : null;
  // Browser: the app opens on the start menu (welcome). Picking an account goes to its home dashboard.
  if (!host && ready && (route === '' || route === 'bienvenida'))
    return (
      <div className="app">
        {exitLayer}
        {infoBar}
        <HostHome
          state={state}
          busy={busy}
          ready={ready}
          onPick={(role) => {
            homeRole = role;
            go('inicio');
          }}
          onExit={() => setExitAsk(true)}
          onOps={() => go('demo')}
        />
      </div>
    );
  if (hostPage && !state) return <div className="loading">{readError ? `Sin conexión con la red: ${readError}` : <Loader big label="Cargando…" />}</div>;
  // Browser routes: "inicio", "enviar", "movimientos/12".
  // Polkadot App routes start with the role: "enviar" (home), "enviar/accion" (send form), "enviar/movimientos/12".
  const parts = route.split('/');
  const [base, section, detail] = hostPage ? parts : [parts[0], parts[0], parts[1]];
  const page = hostPage
    ? section === undefined
      ? 'inicio'
      : section === 'accion'
        ? base
        : section
    : !ready || !state
      ? 'preparar'
      : PAGES.has(base)
        ? base
        : 'inicio';
  const canBack = !!hostPage || (ready && !!state);
  // Where links point: "#movimientos" in the browser, "#enviar/movimientos" in the Polkadot App.
  const link = (s) => {
    if (!hostPage) return s;
    if (s === 'inicio') return base;
    if (s === 'enviar' || s === 'recibido') return `${base}/accion`;
    return `${base}/${s}`;
  };
  const sectionPath = link;

  const action = base === 'enviar' ? ['Enviar', 'send'] : ['Recibir', 'receive'];
  const tabs = hostPage
    ? [
        [base, 'Inicio', 'Inicio', 'home'],
        [`${base}/accion`, action[0], action[0], action[1]],
        [`${base}/movimientos`, 'Movimientos', 'Movs.', 'list'],
        [`${base}/perfil`, 'Perfil', 'Perfil', 'user'],
      ]
    : TABS;
  const navKey = hostPage ? (section ? `${base}/${section}` : base) : page;
  const viewRoles = hostPage ? [hostRole] : ch.ROLES;
  const homeRoles = hostPage ? [hostRole] : ['abuelita', 'nieta'];
  const mainCls = `single slide-${navDir}`;
  // A new key remounts <main>, so its slide plays on every screen change (list -> ticket too). The send form keeps
  // one key across its steps: they animate inside it and must not lose what was typed.
  const screenKey = page === 'enviar' ? navKey : route;

  return (
    <div className={`app${tabs.length ? ' has-tabs' : ''}`}>
      <header className="top">
        {canBack && (
          <button className="back" onClick={goBack} aria-label="Regresar" title="Regresar">
            ‹
          </button>
        )}
        <a className="brand" href={`#${start}`} title="Menú de inicio" aria-label="Iris: ir al menú de inicio">
          <img className="brand-mark" src={`${import.meta.env.BASE_URL}iris-mark.png`} alt="" />
          Iris <span className="tag">remesas</span>
        </a>
        <nav>
          {tabs.map(([k, label, shortLabel, icon]) => (
            <a key={k} href={`#${k}`} className={navKey === k ? 'on' : ''} aria-label={label} aria-current={navKey === k ? 'page' : undefined}>
              <Icon name={icon} />
              <span className="long">{label}</span>
              <span className="short">{shortLabel}</span>
            </a>
          ))}
        </nav>
        <div className={`net ${cfg.mode}`}>{hostPage ? 'Polkadot App' : cfg.mode === 'local' ? 'Cadena local' : 'Polkadot Hub TestNet'}</div>
        {!hostPage && <OpsMenu current={page} onExit={() => setExitAsk(true)} />}
      </header>

      {busy && <BusyOverlay title={busy} hint="Firmando y esperando el bloque" />}
      {exitLayer}
      {toast && (
        <div className="bar error with-icon" onClick={() => setToast(null)} role="alert">
          <Icon name="alert" size={18} /> {toast}
        </div>
      )}
      {infoBar}
      {readError && ready && <NetworkError cfg={cfg} error={readError} />}
      {hostPage && state && <PushWatcher ctx={ctx} me={c.addr.abuelita} />}
      {hostPage && state && <RecurringReminders me={c.addr.abuelita} />}

      {page === 'demo' && (
        <main className="split">
          <Phone title="Abuelita · EE. UU.">
            <Enviar ctx={ctx} />
          </Phone>
          <Phone title="Chelsea · cajera US">
            <CajeroUS ctx={ctx} />
          </Phone>
          <Phone title="Rubén · cajero MX">
            <CajeroMX ctx={ctx} />
          </Phone>
          <Phone title="Nieta · México">
            <Recibido ctx={ctx} />
          </Phone>
        </main>
      )}
      {page === 'inicio' && (
        <main key={screenKey} className={mainCls}>
          <Inicio ctx={ctx} roles={homeRoles} link={link} start={start} onExit={() => setExitAsk(true)} />
        </main>
      )}
      {page === 'enviar' && (
        <main key={screenKey} className={mainCls}>
          <Enviar ctx={ctx} link={link} step={detail} goStep={(st) => go(st === 'monto' ? link('enviar') : `${link('enviar')}/${st}`)} />
        </main>
      )}
      {page === 'avisos' && (
        <main key={screenKey} className={mainCls}>
          <Avisos ctx={ctx} role={hostPage ? hostRole : homeRole} link={link} />
        </main>
      )}
      {page === 'ayuda' && (
        <main key={screenKey} className={mainCls}>
          <AyudaPage ctx={ctx} />
        </main>
      )}
      {page === 'cajero' && (
        <main key={screenKey} className={mainCls}>
          <CashierHub ctx={ctx} />
        </main>
      )}
      {page === 'programados' && (
        <main key={screenKey} className={mainCls}>
          <Programados ctx={ctx} link={link} />
        </main>
      )}
      {page === 'eeuu' && (
        <main key={screenKey} className={mainCls}>
          <EnviarUSA ctx={ctx} link={link} />
        </main>
      )}
      {page === 'transparencia' && (
        <main key={screenKey} className={mainCls}>
          <Transparencia ctx={ctx} />
        </main>
      )}
      {page === 'contactos' && (
        <main key={screenKey} className={mainCls}>
          <Contactos ctx={ctx} role={hostPage ? hostRole : 'abuelita'} link={link} />
        </main>
      )}
      {page === 'cajeroUS' && <main key={screenKey} className={mainCls}><CajeroUS ctx={ctx} /></main>}
      {page === 'cajeroMX' && <main key={screenKey} className={mainCls}><CajeroMX ctx={ctx} /></main>}
      {page === 'recibido' && <main key={screenKey} className={mainCls}><Recibido ctx={ctx} /></main>}
      {page === 'perfil' && <main key={screenKey} className={mainCls}><Perfil ctx={ctx} roles={viewRoles} /></main>}
      {page === 'crear' && (
        <main key={screenKey} className={mainCls}>
          <CrearCuenta ctx={ctx} link={link} go={go} />
        </main>
      )}
      {page === 'movimientos' && (
        <main key={screenKey} className={mainCls}>
          <Movimientos ctx={ctx} roles={viewRoles} ticketId={detail} path={sectionPath('movimientos')} />
        </main>
      )}
      {page === 'preparar' && (
        <main key={screenKey} className={mainCls}>
          <Preparar ctx={ctx} setCfg={setCfg} />
        </main>
      )}

      <footer>
        Reemplazamos al intermediario que decide por uno que solo obedece reglas públicas. <small className="muted">build {__BUILD__}</small>
      </footer>
    </div>
  );
}

/// "Transparencia": the network's numbers, computed in this phone from the contract's public state (chain.js
/// readTransparency). Nothing comes from a server of ours, so anyone can check it in the block explorer.
function Transparencia({ ctx }) {
  const { c, state } = ctx;
  const [t, setT] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    ch.readTransparency(c)
      .then((x) => alive && (setT(x), setError(null)))
      .catch((e) => alive && setError(ch.errorText(e)));
    return () => {
      alive = false;
    };
  }, [c, state?.nextId, state?.transfers.map((x) => x.status).join('')]);
  const contractUrl = c.cfg.explorer ? `${c.cfg.explorer}/address/${c.cfg.remesa}` : null;
  const pct = t && t.success + t.fail ? Math.round((t.success * 100) / (t.success + t.fail)) : null;

  return (
    <div className="stack transparency">
      <div className="screen">
        <h2>Transparencia</h2>
        <p className="muted">Estos números se calculan en tu teléfono leyendo el contrato. Nadie, ni nosotros, puede editarlos.</p>
        {error && <p className="bad">No se pudieron leer los números ahora. Inténtalo en un momento.</p>}
        {!t && !error && <Skeleton rows={4} />}
        {t && (
          <>
            <div className="stat-grid">
              <div className="stat">
                <small>Enviado</small>
                <strong>{ch.fmtUSD(t.usd)}</strong>
              </div>
              <div className="stat">
                <small>Entregado en México</small>
                <strong>{ch.fmtMXN(t.mxn)}</strong>
              </div>
              <div className="stat">
                <small>Envíos completados</small>
                <strong>{t.completed}</strong>
              </div>
              <div className="stat ok">
                <small>Ahorro de la comunidad*</small>
                <strong>
                  {ch.fmtUSD(t.saving[0]).replace(' USD', '')} – {ch.fmtUSD(t.saving[1])}
                </strong>
              </div>
            </div>
            <small className="muted">
              * Contra un envío tradicional que cuesta entre 5% y 7%, contando el margen de los cajeros (nunca más de lo que permite el contrato). Aproximado.
              {t.read < t.total && ` Cuenta los últimos ${t.read} de ${t.total} envíos.`}
            </small>
          </>
        )}
      </div>

      {t && (
        <>
          <div className="screen">
            <h3>Las reglas que nadie puede cambiar a escondidas</h3>
            <div className="card">
              <div className="row"><span>Comisión para ti</span><strong className="ok">0%</strong></div>
              <div className="row"><span>Referencia Banxico</span><span>1 USD = {ch.fmtFx(t.referenceRate)} MXN</span></div>
              <div className="row"><span>Margen máximo de un cajero</span><span>{ch.fmtPct(t.maxSpreadBps)}</span></div>
              <div className="row"><span>Ningún cajero puede darte menos de</span><strong>{ch.fmtFx(t.floorRate)} MXN</strong></div>
              <div className="row"><span>Si el cajero de México no paga</span><span>15 min y pasa al siguiente</span></div>
              <div className="row"><span>Si no confirmas que te llegó</span><span>Se libera en 24 h</span></div>
            </div>
          </div>

          <div className="screen">
            <h3>Quién responde por tu dinero</h3>
            <p className="muted">Cada cajero bloquea su propia garantía en el contrato antes de atender. Si falla, la garantía no es suya.</p>
            <div className="card">
              <div className="row"><span>Cajeros en EE. UU. activos</span><strong>{t.us.count}</strong></div>
              <div className="row"><span>Su garantía</span><span>{ch.fmtUSD(t.us.collateral)}</span></div>
              <div className="row"><span>Cajeros en México activos</span><strong>{t.mx.count}</strong></div>
              <div className="row"><span>Su garantía</span><span>{ch.fmtUSD(t.mx.collateral)}</span></div>
              <div className="row"><span>Garantía en uso ahora</span><span>{ch.fmtUSD(t.us.locked + t.mx.locked)}</span></div>
              <div className="row"><span>Pasos cumplidos por los cajeros</span><span>{pct === null ? '—' : `${pct}% (${t.success} de ${t.success + t.fail})`}</span></div>
            </div>
          </div>

          <div className="screen">
            <h3>Los envíos</h3>
            <div className="card">
              <div className="row"><span>Tiempo típico hasta el SPEI</span><strong>{t.medianSeconds === null ? '—' : ch.fmtElapsed(t.medianSeconds)}</strong></div>
              <div className="row"><span>En curso ahora</span><span>{t.inProgress}</span></div>
              <div className="row"><span>Reservas que caducaron (sin cobro)</span><span>{t.expired}</span></div>
              <div className="row"><span>En disputa</span><span>{t.disputed}</span></div>
            </div>
            {t.inverse && t.inverse.total > 0 && (
              <>
                <h3 className="transp-sub">México → EE. UU.</h3>
                <div className="card">
                  <div className="row"><span>Envíos completados</span><strong>{t.inverse.completed}</strong></div>
                  <div className="row"><span>Enviado desde México</span><span>{ch.fmtMXN(t.inverse.mxn)}</span></div>
                  <div className="row"><span>Entregado en EE. UU.</span><span>{ch.fmtUSD(t.inverse.usd)}</span></div>
                  <div className="row"><span>En curso ahora</span><span>{t.inverse.inProgress}</span></div>
                </div>
              </>
            )}
            {contractUrl && (
              <a className="cta subtle" href={contractUrl} target="_blank" rel="noreferrer">
                <span>
                  <strong>Verifícalo tú mismo</strong>
                  <small className="mono">Contrato {short(c.cfg.remesa)} en el explorador de bloques</small>
                </span>
                <Icon name="chevron" size={18} />
              </a>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/// "¿Cuánto llega?": Iris against a traditional remittance (5–7% between fee and exchange markup, on today's Banxico
/// reference). A generic range from the project document, not any company's published price.
function Comparador({ amountWei, irisMXN, referenceRate }) {
  const [best, worst] = ch.traditionalMXN(amountWei, referenceRate);
  const pct = (v) => `${Math.max(4, Number((v * 1000n) / irisMXN) / 10)}%`;
  const rows = [
    ['Iris', irisMXN, 'Comisión $0 · margen del cajero incluido', 'iris'],
    [`Envío tradicional (${ch.TRADITIONAL_BPS[0] / 100}%)`, best, 'En el mejor caso', ''],
    [`Envío tradicional (${ch.TRADITIONAL_BPS[1] / 100}%)`, worst, 'Con el costo más alto del rango', ''],
  ];
  return (
    <div className="card comparador">
      <h3>¿Cuánto llega a México?</h3>
      <ul>
        {rows.map(([label, v, hint, cls]) => (
          <li key={label} className={cls}>
            <span className="cmp-head">
              <span>{label}</span>
              <strong>{ch.fmtMXN(v)}</strong>
            </span>
            <span className="cmp-bar">
              <span style={{ width: pct(v) }} />
            </span>
            <small className="muted">{hint}</small>
          </li>
        ))}
      </ul>
      <p className="cmp-total">
        <Icon name="bolt" size={18} />
        <span>
          Con Iris llegan <strong>{ch.fmtMXN(irisMXN - best)}</strong> a <strong>{ch.fmtMXN(irisMXN - worst)}</strong> más.
        </span>
      </p>
      <small className="muted">Comparación aproximada con la referencia Banxico de hoy. No es el precio de una empresa en particular.</small>
    </div>
  );
}

// ---------- MX -> US: "Enviar a EE. UU." (RemesaInversa) ----------
// The mirror of Enviar: pesos by SPEI in Mexico, dollars by Zelle in the US, through cashiers who compete and lock
// collateral. Both banks are simulated, like the rest of the demo. In the browser demo the sender is "nieta"
// (México) and the recipient "abuelita" (EE. UU.); in the Polkadot App both are the person's one account.

const INV_STATUS_ES = {
  Reserved: 'Esperando tu SPEI',
  Assigned: 'Cajero de EE. UU. pagando',
  Paid: 'Zelle enviado',
  Confirmed: 'Entregado',
  Disputed: 'En disputa (congelado)',
  Expired: 'Caducado',
};
const INV_QUICK = ['500', '1000', '2000', '5000'];
const INV_MIN_MXN = 20;
const INV_POLL_MS = 4000;

/// Polls RemesaInversa for one account: market, simulated USD balance and its MX -> US transfers.
function useInverse(c, me, state, tick) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!c.cfg.inversa || !me) return;
    let alive = true;
    const load = () =>
      ch
        .readInverse(c, me, { referenceRate: state.referenceRate, maxSpreadBps: state.maxSpreadBps })
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e) => alive && setError(ch.errorText(e)));
    load();
    const t = setInterval(load, INV_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [c, me, state.referenceRate, state.maxSpreadBps, tick]);
  return { data, error };
}

function EnviarUSA({ ctx, link }) {
  const { c, state, busy, run, now } = ctx;
  const sender = c.addr.nieta;
  const receiver = c.addr.abuelita;
  const [tick, setTick] = useState(0);
  const mine = useInverse(c, sender, state, tick);
  const theirs = useInverse(c, receiver === sender ? null : receiver, state, tick);
  const inbox = receiver === sender ? mine.data : theirs.data;

  const [step, setStep] = useState('monto');
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState('');
  const [to, setTo] = useState(null); // { address, profile } once the username resolves
  const [q, setQ] = useState(null);
  const [dismissed, setDismissed] = useState(null);

  const typed = parseAmount(amount);
  const tooSmall = !!typed && typed < ch.parseUnits(String(INV_MIN_MXN), 18);
  const amountWei = tooSmall ? null : typed;
  useEffect(() => {
    setQ(null);
    if (!amountWei || !c.cfg.inversa) return;
    let alive = true;
    const t = setTimeout(() => ch.quoteInverse(c, amountWei).then((x) => alive && setQ(x)).catch(() => alive && setQ(null)), 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [c, amountWei]);
  useEffect(() => {
    setTo(null);
    const k = key.trim().replace(/^@/, '').toLowerCase();
    if (k.length < 3) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const address = await ch.resolveUsername(c, k);
        if (!alive || !address || address === ZERO) return alive && setTo({ address: null });
        const profile = await ch.getProfile(c, address);
        if (alive) setTo({ address, profile });
      } catch {
        if (alive) setTo({ address: null });
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [c, key]);

  if (!c.cfg.inversa)
    return (
      <div className="screen">
        <h2>Enviar a EE. UU.</h2>
        <Empty icon="send" title="Muy pronto" hint="Esta versión todavía no tiene el contrato de envíos de México a EE. UU." />
      </div>
    );

  const noCashier = !!amountWei && !!q && (q.mx === ZERO || q.us === ZERO);
  const amountOk = !!amountWei && !!q && !noCashier;
  const rate = mine.data?.rate ?? 0n; // MXN per USD received
  // amountWei can be empty for one render while an old quote is still in q (e.g. right after sending).
  const effRate = amountWei && q && !noCashier && q.amountUSD > 0n ? (amountWei * ch.RATE_SCALE) / q.amountUSD : 0n;
  const keyOk = !!to?.address && to.address !== sender;
  const current = (mine.data?.transfers ?? []).find((t) => t.sender === sender && t.id !== dismissed && ['Reserved', 'Assigned', 'Paid', 'Expired'].includes(t.statusName));
  const incoming = (inbox?.transfers ?? []).filter((t) => t.recipient === receiver && ['Assigned', 'Paid'].includes(t.statusName));
  const done = (inbox?.transfers ?? []).filter((t) => t.recipient === receiver && ['Confirmed', 'Disputed'].includes(t.statusName)).slice(0, 5);
  const refresh = () => setTick((x) => x + 1);

  const reserve = async () => {
    const tx = await run('Reservando tu envío', async () => {
      await bio.verifyBiometric(sender);
      return ch.send(c, 'nieta', 'inversa', 'reserve', [key.trim().replace(/^@/, '').toLowerCase(), amountWei]);
    });
    if (tx) {
      setStep('monto');
      setAmount('');
      setKey('');
      refresh();
    }
  };

  return (
    <div className="stack inversa">
      <div className="screen">
        {current ? (
          <InverseTracker ctx={ctx} t={current} usRate={mine.data?.market?.us?.rate ?? 0n} onNew={() => (setDismissed(current.id), refresh())} onChange={refresh} />
        ) : (
          <>
            <div className="steps" aria-label={`Paso ${['monto', 'para', 'revisar'].indexOf(step) + 1} de 3`}>
              {['Monto', 'Destinatario', 'Revisar'].map((s, i) => {
                const at = ['monto', 'para', 'revisar'].indexOf(step);
                return (
                  <div key={s} className={`step${i < at ? ' done' : ''}${i === at ? ' now' : ''}`}>
                    <span className="bar-fill" />
                    <small>{s}</small>
                  </div>
                );
              })}
            </div>

            {step === 'monto' && (
              <>
                <h2>Enviar a EE. UU.</h2>
                <p className="muted">Pagas en pesos por SPEI y tu familiar recibe dólares por Zelle. Sin comisión.</p>
                <div className="fx">
                  <label className="fx-row">
                    <span className="fx-label">Envías</span>
                    <span className="fx-line">
                      <span className="fx-prefix">$</span>
                      <input className="fx-input" inputMode="decimal" autoFocus value={ch.showAmount(amount)} onChange={(e) => setAmount(ch.cleanAmount(e.target.value))} aria-label="Monto en pesos" />
                      <span className="fx-cur">
                        <Flag country="MX" /> MXN
                      </span>
                    </span>
                  </label>
                  <div className="fx-sep">
                    <span className="fx-rate">
                      {rate ? `1 USD = ${ch.fmtFx(rate)} MXN` : '—'} · <span className="ok">Comisión $0</span>
                    </span>
                    {rate > 0n && state.referenceRate > 0n && <span className="fx-ref">Banxico hoy: {ch.fmtFx(state.referenceRate)}</span>}
                  </div>
                  <div className="fx-row">
                    <span className="fx-label">Recibe</span>
                    <span className="fx-line">
                      <Money text={q?.amountUSD && !noCashier ? ch.fmtUSD(q.amountUSD).replace(' USD', '') : '$0.00'} className="fx-out" />
                      <span className="fx-cur">
                        <Flag country="US" /> USD
                      </span>
                    </span>
                  </div>
                </div>
                <div className="amount-chips">
                  {INV_QUICK.map((a) => (
                    <button key={a} type="button" className={amount === a ? 'on' : ''} onClick={() => (haptic(6), setAmount(a))}>
                      ${Number(a).toLocaleString('es-MX')}
                    </button>
                  ))}
                </div>
                {tooSmall && <small className="bad">El mínimo por envío es ${INV_MIN_MXN} MXN.</small>}
                {noCashier && amountWei && <small className="bad">Ningún cajero puede atender {ch.fmtMXN(amountWei)} ahora. Prueba con un monto menor.</small>}
                <button type="button" className="primary big-btn" disabled={!amountOk} onClick={() => setStep('para')}>
                  Continuar
                </button>
              </>
            )}

            {step === 'para' && (
              <>
                <h2>¿Quién recibe en EE. UU.?</h2>
                <label className="search-field">
                  <Icon name="user" size={18} />
                  <input value={key} autoCapitalize="none" spellCheck={false} placeholder="Escribe su @usuario" onChange={(e) => setKey(e.target.value.trim().replace(/^@/, '').toLowerCase())} />
                </label>
                {to?.address && to.address !== sender && (
                  <div className="pick-card">
                    <Avatar profile={to.profile} size={44} />
                    <span className="move-main">
                      <strong className="move-title">{to.profile.name || `@${to.profile.username}`}</strong>
                      <small className="muted">@{to.profile.username}</small>
                    </span>
                    <span className="ok pick-check" aria-hidden="true">
                      ✓
                    </span>
                  </div>
                )}
                {to?.address === sender && <small className="bad">Ese eres tú: escribe el @usuario de quien recibe.</small>}
                {to && !to.address && key.length >= 3 && <small className="bad">No encontramos a @{key}.</small>}
                <div className="actions">
                  <button type="button" onClick={() => setStep('monto')}>
                    Atrás
                  </button>
                  <button type="button" className="primary" disabled={!keyOk} onClick={() => setStep('revisar')}>
                    Continuar
                  </button>
                </div>
              </>
            )}

            {step === 'revisar' && amountOk && keyOk && (
              <>
                <h2>Revisa tu envío</h2>
                <div className="review-hero">
                  <Avatar profile={to.profile} size={56} />
                  <small className="muted">@{to.profile.username} recibe</small>
                  <Money text={ch.fmtUSD(q.amountUSD).replace(' USD', '')} className="review-amount" />
                  <span className="fx-cur">
                    <Flag country="US" /> USD
                  </span>
                </div>
                <div className="card review">
                  <div className="row"><span>Tú envías</span><strong>{ch.fmtMXN(amountWei)}</strong></div>
                  <div className="row"><span>Tipo de cambio</span><span>1 USD = {ch.fmtFx(effRate)} MXN</span></div>
                  {state.referenceRate > 0n && <div className="row"><span>Referencia Banxico</span><span>1 USD = {ch.fmtFx(state.referenceRate)} MXN</span></div>}
                  <div className="row"><span>Comisión</span><span className="ok">$0.00</span></div>
                  <div className="row"><span>Pagas con</span><span>SPEI <Simulado /></span></div>
                  <div className="row"><span>Llega por</span><span>Zelle <Simulado /></span></div>
                </div>
                <div className="guarantee">
                  <Icon name="shield" size={18} />
                  <span>Al confirmar, el cajero de México <strong>aparta su garantía en el contrato</strong> y tu tipo de cambio queda fijo por 15 minutos.</span>
                </div>
                <div className="actions">
                  <button type="button" onClick={() => setStep('para')}>
                    Atrás
                  </button>
                  <button type="button" className="primary pay" disabled={!!busy} onClick={() => (haptic(8), reserve())}>
                    Enviar {ch.fmtMXN(amountWei)}
                  </button>
                </div>
              </>
            )}
          </>
        )}
        {mine.error && <small className="bad">No se pudo leer el contrato ahora. Reintentando…</small>}
      </div>

      <div className="screen">
        <div className="section-head">
          <h3>Te enviaron desde México</h3>
          <span className="muted">
            Saldo Zelle <Simulado />: <strong>{inbox ? ch.fmtUSD(inbox.usdBalance) : '…'}</strong>
          </span>
        </div>
        {inbox === null && <Skeleton rows={2} />}
        {inbox && incoming.length === 0 && done.length === 0 && <p className="muted">Cuando alguien en México te envíe dinero, lo verás aquí.</p>}
        {incoming.map((t) => (
          <InverseIncoming key={String(t.id)} ctx={ctx} t={t} onChange={refresh} />
        ))}
        {done.length > 0 && (
          <ul className="moves">
            {done.map((t) => (
              <li key={String(t.id)} className="move">
                <span className="move-icon in" aria-hidden="true">
                  <Icon name="receive" size={18} />
                </span>
                <span className="move-main">
                  <span className="move-title">{ch.fmtUSD(t.amountUSD)}</span>
                  <small className="muted">
                    {INV_STATUS_ES[t.statusName]} · {fmtDate(t.paidAt || t.createdAt)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/// The sender's open MX -> US transfer: where to pay by SPEI, then each step as the cashiers move it.
function InverseTracker({ ctx, t, usRate, onNew, onChange }) {
  const { c, busy, run, now } = ctx;
  const name = useNames(c, [t.recipient, t.cashierMX, t.cashierUS]);
  const [mxInfo, setMxInfo] = useState(null);
  useEffect(() => {
    ch.getInverseCashier(c, t.cashierMX).then((k) => setMxInfo(k.bankInfo)).catch(() => setMxInfo(''));
  }, [c, t.cashierMX]);
  const left = Number(t.deadline) - now;
  const steps = [
    ['Envío creado', 'El cajero de México apartó su garantía', true],
    ['SPEI recibido', 'Un cajero en EE. UU. tomó tu envío', ['Assigned', 'Paid'].includes(t.statusName)],
    ['Zelle enviado', 'El dólar llegó a su cuenta', t.statusName === 'Paid'],
  ];
  if (t.statusName === 'Expired')
    return (
      <div className="result-hero">
        <h2>La reserva caducó</h2>
        <p className="muted">No se cobró nada y la garantía del cajero se liberó.</p>
        <button type="button" className="primary big-btn" onClick={onNew}>
          Nuevo envío
        </button>
      </div>
    );
  return (
    <>
      <h2>{t.statusName === 'Paid' ? '¡Llegó a EE. UU.!' : 'Tu envío a EE. UU.'}</h2>
      <div className="review-hero">
        <small className="muted">{name(t.recipient)} recibe</small>
        {/* Until a US cashier is assigned the exact dollars are not fixed: show the estimate with today's best one. */}
        <Money text={ch.fmtUSD(t.amountUSD || (t.usdtAmount * usRate) / ch.RATE_SCALE).replace(' USD', '')} className="review-amount" />
        <span className="fx-cur">
          <Flag country="US" /> USD {t.amountUSD ? '' : 'aprox.'}
        </span>
      </div>
      {t.statusName === 'Reserved' && (
        <div className="bank spei">
          <div className="bank-head">
            Paga por SPEI · envío #{String(t.id)} <Simulado />
          </div>
          <div className="row">
            <span>A</span>
            <span>{mxInfo ?? '…'}</span>
          </div>
          <div className="amount">{ch.fmtMXN(t.amountMXN)}</div>
          <div className="row muted">
            <span>El cajero suelta</span>
            <span>{ch.fmtUSD(t.usdtAmount).replace(' USD', '')} en dólar digital</span>
          </div>
          {left > 0 ? (
            <small className={left < 120 ? 'bad' : 'muted'}>En la demo el SPEI es simulado: el cajero lo confirma solo. Plazo: {mmss(left)}</small>
          ) : (
            <button type="button" disabled={!!busy} onClick={() => run('Liberando la reserva', () => ch.send(c, 'nieta', 'inversa', 'expireReservation', [t.id])).then(onChange)}>
              Liberar y empezar de nuevo
            </button>
          )}
        </div>
      )}
      <ol className="timeline-v">
        {steps.map(([title, hint, ok], i) => (
          <li key={title} className={ok ? 'done' : steps[i - 1]?.[2] ? 'now' : ''}>
            <span className="tl-dot" aria-hidden="true" />
            <span className="tl-text">
              <strong>{title}</strong>
              <small className="muted">{hint}</small>
            </span>
          </li>
        ))}
      </ol>
      <div className="card">
        <div className="row"><span>Enviaste</span><span>{ch.fmtMXN(t.amountMXN)}</span></div>
        <div className="row"><span>Dólar digital</span><span>{ch.fmtUSD(t.usdtAmount)}</span></div>
        <div className="row"><span>Comisión</span><span className="ok">$0.00</span></div>
        {t.folio && <div className="row"><span>Confirmación Zelle</span><span className="mono">{t.folio}</span></div>}
        <div className="row"><span>Cajero México</span><span>{name(t.cashierMX)}</span></div>
        {t.cashierUS !== ZERO && <div className="row"><span>Cajero EE. UU.</span><span>{name(t.cashierUS)}</span></div>}
      </div>
      {t.statusName === 'Paid' && (
        <button type="button" className="primary big-btn" onClick={onNew}>
          Nuevo envío
        </button>
      )}
    </>
  );
}

/// For the person in the US: money coming from Mexico, and "me llegó" / "no me llegó" once the Zelle is sent.
function InverseIncoming({ ctx, t, onChange }) {
  const { c, busy, run } = ctx;
  const name = useNames(c, [t.sender]);
  const act = (label, fn) => run(label, () => ch.send(c, 'abuelita', 'inversa', fn, [t.id])).then(onChange);
  return (
    <div className={`notice ${t.statusName === 'Paid' ? '' : 'wait'} inv-incoming`}>
      {t.statusName === 'Assigned' ? (
        <span>
          <Loader /> {name(t.sender)} te está enviando dinero desde México. Un cajero en EE. UU. está pagando tu Zelle.
        </span>
      ) : (
        <>
          <span>
            <strong>Recibiste {ch.fmtUSD(t.amountUSD)}</strong> por Zelle <Simulado /> de {name(t.sender)}. Confirmación <span className="mono">{t.folio}</span>.
          </span>
          <div className="actions">
            <button type="button" className="primary" disabled={!!busy} onClick={() => act('Confirmando', 'confirm')}>
              Sí, me llegó
            </button>
            <button type="button" disabled={!!busy} onClick={() => act('Avisando que no llegó', 'dispute')}>
              No me llegó
            </button>
          </div>
          <small className="muted">Si no respondes en 24 h, el contrato lo da por recibido.</small>
        </>
      )}
    </div>
  );
}

/// "Cobrar": two ways to ask for money, both with only the public @username and an optional amount in USD.
/// QR: shown in person and scanned from "Enviar". Link: sent by WhatsApp or any app; it opens Iris with the
/// @username and the amount filled in.
function CobrarCard({ ctx, username }) {
  const [mode, setMode] = useState('qr');
  const [amount, setAmount] = useState('');
  const [qr, setQr] = useState(null);
  const [note, setNote] = useState(null);
  const asked = ch.cobroAmount(amount);
  useEffect(() => {
    if (!username) return setQr(null);
    QRCode.toDataURL(ch.cobroQr(username, asked), { margin: 1, width: 180 }).then(setQr);
  }, [username, asked]);
  if (!username)
    return (
      <div className="card">
        <strong>Cobrar</strong>
        <small className="muted">Elige tu @usuario en Perfil para poder cobrar.</small>
      </div>
    );
  const link = ch.cobroLink(username, asked);
  const what = asked ? ch.fmtUSD(ch.parseUnits(asked, 18)) : 'dinero';
  const message = `¡Hola! Envíame ${what} con Iris a @${username}: ${link}
Si el enlace no abre, entra a iris-remesas.dot en la Polkadot App y envía a @${username}.`;
  const flash = (t) => {
    setNote(t);
    setTimeout(() => setNote(null), 2500);
  };
  const copy = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(done);
    } catch {
      flash('No se pudo copiar aquí: mantén presionado el enlace para copiarlo.');
    }
  };
  const share = async () => {
    if (navigator.share) {
      try {
        return await navigator.share({ title: 'Cobro con Iris', text: message });
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    copy(message, 'Mensaje copiado: pégalo donde quieras.');
  };
  const whatsapp = async () => {
    const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
    if (!ctx.inHost) return void window.open(url, '_blank', 'noopener');
    const m = await import('./host.js');
    const r = await m.openExternal(url);
    if (r !== 'opened') flash(r === 'denied' ? 'Sin ese permiso no podemos abrir WhatsApp. Usa «Copiar enlace».' : 'No se pudo abrir WhatsApp. Usa «Copiar enlace».');
  };

  return (
    <div className="card cobrar">
      <div className="card-head">
        <strong>Cobrar</strong>
      </div>
      <div className="chips" role="tablist" aria-label="Forma de cobrar">
        {[
          ['qr', 'Código QR'],
          ['link', 'Enlace de cobro'],
        ].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>
            {label}
          </button>
        ))}
      </div>
      <label className="cobro-amount">
        <span>¿Cuánto te deben enviar? (opcional)</span>
        <span className="at-input">
          <span>$</span>
          <input inputMode="decimal" value={ch.showAmount(amount)} onChange={(e) => setAmount(ch.cleanAmount(e.target.value))} placeholder="Cualquier monto" aria-label="Monto a cobrar en dólares" />
          <span className="muted">USD</span>
        </span>
      </label>

      {mode === 'qr' && (
        <>
          {qr && <img className="qr" src={qr} alt={`Código QR para enviarte ${what} a @${username}`} />}
          <small className="muted">
            Muéstralo para que te envíen {what}. Lo escanean desde «Enviar» y les llena tu @usuario{asked ? ' y el monto' : ''}.
          </small>
        </>
      )}

      {mode === 'link' && (
        <>
          <input className="mono cobro-link" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Tu enlace de cobro" />
          <div className="cobro-actions">
            <button type="button" className="primary" onClick={whatsapp}>
              Enviar por WhatsApp
            </button>
            <button type="button" onClick={share}>
              Compartir
            </button>
            <button type="button" onClick={() => copy(link, 'Enlace copiado.')}>
              Copiar enlace
            </button>
          </div>
          <small className="muted">
            Quien lo abra entra a Iris con tu @usuario{asked ? ' y el monto' : ''} ya puestos. Solo lleva tu @usuario: nunca tu CLABE.
          </small>
        </>
      )}
      {note && <small className="ok">{note}</small>}
    </div>
  );
}

/// Read errors in plain words. The usual one: the browser is on Polkadot TestNet, whose deployed Remesa is an older
/// version without the new functions (profiles, movements, encrypted CLABE), so every read reverts.
function NetworkError({ cfg, error }) {
  const outdated = cfg.mode === 'testnet' && /revert|returned no data|does not exist/i.test(error);
  const useLocal = () => {
    LS.set('remesa.mode', 'local');
    location.hash = 'inicio';
    location.reload();
  };
  if (!outdated) return <div className="bar error">Sin conexión con la red: {error}</div>;
  return (
    <div className="bar error net-error">
      <strong>El contrato de Polkadot TestNet es una versión anterior.</strong>
      <span>No tiene las funciones nuevas (perfil, movimientos, CLABE cifrada). Despliega los contratos nuevos en ⚙ → Preparar la demo{import.meta.env.DEV ? ', o vuelve a la cadena local de tu PC.' : '.'}</span>
      <span className="actions">
        {import.meta.env.DEV && (
          <button type="button" className="primary small-btn" onClick={useLocal}>
            Usar la cadena local
          </button>
        )}
        <a className="small-btn link-btn" href="#preparar">
          Ir a Preparar
        </a>
      </span>
    </div>
  );
}

// ---------- home: banking-app style ----------

/// Line icons drawn inline (no icon font or external file), 24×24, inherit the text color.
const ICONS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5',
  send: 'M5 19 19 5M9 5h10v10',
  receive: 'M19 5 5 19M15 19H5V9',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2',
  help: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 13a7.5 7.5 0 0 0 0-2l2-1.5-2-3.4-2.3 1a7.5 7.5 0 0 0-1.7-1L15 3.5h-4l-.4 2.6a7.5 7.5 0 0 0-1.7 1l-2.3-1-2 3.4 2 1.5a7.5 7.5 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a7.5 7.5 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.5 7.5 0 0 0 1.7-1l2.3 1 2-3.4Z',
  chevron: 'M9 6l6 6-6 6',
  shield: 'M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6l-7-3Z',
  bolt: 'M13 3 5 14h6l-1 7 8-11h-6l1-7Z',
  percent: 'M19 5 5 19M7.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM16.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  eyeOff: 'M3 3l18 18M10.6 6c.5-.1.9-.1 1.4-.1C18 5.9 21.5 12 21.5 12a17 17 0 0 1-3.2 3.9M6.6 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2 2 0 0 0 4 0',
  alert: 'M12 4 2.5 20h19L12 4ZM12 10v4.5M12 17.5h.01',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  inbox: 'M4 13l2.5-7h11L20 13v6H4v-6ZM4 13h4.5l1.5 2.5h4l1.5-2.5H20',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c1-3.5 3.5-5 6.5-5s5.5 1.5 6.5 5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 15c2 .6 3.2 2.2 3.5 5',
};
function Icon({ name, size = 22 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/// Grey shimmering placeholders shaped like the content, while it loads (like banking apps).
function Skeleton({ rows = 3 }) {
  return (
    <div className="skeleton" role="status" aria-label="Cargando">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-row">
          <span className="sk sk-circle" />
          <span className="sk-lines">
            <span className="sk sk-line" />
            <span className="sk sk-line short" />
          </span>
          <span className="sk sk-amount" />
        </div>
      ))}
    </div>
  );
}

/// Friendly empty state: icon in a soft circle, a title and a hint.
function Empty({ icon = 'inbox', title, hint, children }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={28} />
      </span>
      <strong>{title}</strong>
      {hint && <small className="muted">{hint}</small>}
      {children}
    </div>
  );
}

/// Appearance picker (Automático / Claro / Oscuro), remembered on this device.
/// Español / English (src/i18n.js). Switching reloads the app.
function LanguagePicker() {
  const lang = savedLang();
  return (
    <div className="theme-pick" role="radiogroup" aria-label="Idioma" translate="no">
      {LANGS.map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={lang === k} className={lang === k ? 'on' : ''} onClick={() => lang !== k && setLang(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

function ThemePicker() {
  const [mode, setMode] = useState(savedTheme);
  useEffect(() => {
    applyTheme(mode);
    if (mode !== 'auto') return;
    // Automatic: follow the phone/computer when it switches (e.g. at night), also for the browser bar color.
    const mq = matchMedia('(prefers-color-scheme: light)');
    const on = () => applyTheme('auto');
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [mode]);
  return (
    <div className="theme-pick" role="radiogroup" aria-label="Apariencia">
      {THEMES.map(([k, label]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={mode === k}
          className={mode === k ? 'on' : ''}
          onClick={() => {
            saveTheme(k);
            setMode(k);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/// Hide/show balances, remembered on this device (a common banking-app privacy control).
function useHideBalance() {
  const [hidden, setHidden] = useState(() => !!LS.get('iris.hideBalance'));
  const toggle = () => {
    LS.set('iris.hideBalance', !hidden);
    setHidden(!hidden);
  };
  return [hidden, toggle];
}

/// ⚙ menu with the operator screens (demo split, cashiers, setup).
function OpsMenu({ current, onExit }) {
  const ref = useRef(null);
  const close = () => ref.current?.removeAttribute('open');
  return (
    <details className="ops" ref={ref}>
      <summary aria-label="Operación y demo" title="Operación y demo">
        <Icon name="gear" />
      </summary>
      <div className="ops-pop" onClick={close}>
        <small className="muted">Operación</small>
        <a href="#bienvenida">Menú de inicio</a>
        {OPS.map(([k, label]) => (
          <a key={k} href={`#${k}`} className={current === k ? 'on' : ''}>
            {label}
          </a>
        ))}
        <button type="button" className="ops-exit" onClick={onExit}>
          Salir de la app
        </button>
      </div>
    </details>
  );
}

// Best MXN per USD right now with the demo cashiers (US rate × MX rate), for the home screens.
// From the cashiers the contract serves users with (not this device's demo cashiers, which a phone does not have).
const homeRate = (state) => ch.marketRate(state?.market);

// Inside the Polkadot App, before connecting: a welcome screen. No addresses, tokens or gas on screen.
/// Inside the Polkadot App: whether this device is signed in to Iris, with the way in or out.
function SessionCard({ session, profile, accounts, busy, ready, onLogin, onCreate, onAdd, onLogout }) {
  const [switching, setSwitching] = useState(false);
  if (session)
    return (
      <div className="session-card on wrap">
        {profile?.username ? (
          <Avatar profile={profile} size={44} />
        ) : (
          <span className="session-icon">
            <Icon name="shield" size={20} />
          </span>
        )}
        <span className="session-text">
          <strong>{profile?.username ? `@${profile.username}` : profile ? 'Cuenta sin registrar' : 'Sesión iniciada'}</strong>
          <small>
            {profile?.name ? `${profile.name} · ` : ''}
            <span className="mono">{short(session)}</span>
          </small>
        </span>
        <button type="button" className="small-btn" disabled={!!busy} onClick={onLogout}>
          Cerrar sesión
        </button>
        <span className="session-links">
          {accounts && (
            <button type="button" className="link add-account" disabled={!!busy || !ready} onClick={() => setSwitching(!switching)}>
              {switching ? 'Ocultar mis cuentas' : 'Cambiar de cuenta'}
            </button>
          )}
          {onAdd && (
            <button type="button" className="link add-account" disabled={!!busy || !ready} onClick={onAdd}>
              + Agregar otra cuenta
            </button>
          )}
        </span>
        {switching && accounts && <AccountSwitcher accounts={accounts} busy={busy} />}
      </div>
    );
  return (
    <div className="session-card stacked">
      <span className="session-head">
        <span className="session-icon">
          <Icon name="user" size={20} />
        </span>
        <span className="session-text">
          <strong>Bienvenido a Iris</strong>
          <small>Tu cuenta y tus llaves se quedan en tu Polkadot App: Iris nunca las ve.</small>
        </span>
      </span>
      <span className="session-actions">
        <button type="button" className="primary" disabled={!!busy || !ready} onClick={onCreate}>
          Crear cuenta
        </button>
        <button type="button" disabled={!!busy || !ready} onClick={onLogin}>
          Iniciar sesión
        </button>
        {onAdd && (
          <button type="button" className="link add-account" disabled={!!busy || !ready} onClick={onAdd}>
            + Agregar otra cuenta
          </button>
        )}
      </span>
    </div>
  );
}

/// Inside the Polkadot App: the person's accounts on this device (tap one to use it) and "Crear otra cuenta".
function AccountSwitcher({ accounts, busy }) {
  const [rows, setRows] = useState(null);
  // Read once when it opens: `accounts` is a new object on every render of the app (the clock ticks every second).
  useEffect(() => {
    let alive = true;
    accounts
      .list()
      .then((r) => alive && setRows(r.filter((x) => x.username || x.current))) // empty accounts only if in use
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);
  const others = (rows ?? []).filter((r) => !r.current);
  return (
    <div className="card account-switcher">
      <h3>Tus cuentas</h3>
      {rows === null && <Skeleton rows={2} />}
      {rows && (
        <ul className="contact-list">
          {rows.map((r) => (
            <li key={r.index}>
              <Avatar profile={r.profile?.username ? r.profile : { name: '?' }} size={40} />
              <span className="move-main">
                <strong className="move-title">{r.username ? `@${r.username}` : 'Cuenta sin registrar'}</strong>
                <small className="muted mono">{short(r.address)}</small>
              </span>
              {r.current ? (
                <span className="st Confirmed">En uso</span>
              ) : (
                <button type="button" className="small-btn" disabled={!!busy} onClick={() => accounts.switchTo(r.index, r.username ? HOST_PAGE.abuelita : `${HOST_PAGE.abuelita}/crear`)}>
                  Usar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {rows && others.length === 0 && <small className="muted">Solo tienes esta cuenta en este dispositivo.</small>}
      <button type="button" className="with-icon center-content" disabled={!!busy} onClick={accounts.add}>
        + Crear otra cuenta
      </button>
      <small className="muted">Cada cuenta tiene su propio @usuario, historial y cuenta bancaria. Todas quedan en tu Polkadot App.</small>
    </div>
  );
}

/// "Crear cuenta" from the start screen: the guided sign-up (user, profile, optional CLABE) for the person's one
/// account. Someone who already has an account is told so and sent on, instead of signing up twice.
function CrearCuenta({ ctx, link, go }) {
  const { state } = ctx;
  const p = state.profiles.nieta; // one account per person: "nieta" and "abuelita" are the same address here
  const done = () => {
    ctx.notify('¡Tu cuenta está lista! Ya puedes enviar y recibir dinero.');
    go(link('inicio'));
  };
  if (p.username)
    return (
      <div className="screen">
        <div className="result-hero">
          <Avatar profile={p} size={64} />
          <h2>Ya tienes una cuenta</h2>
          <p className="muted">
            Iniciaste sesión como <strong>@{p.username}</strong>.{ctx.accounts ? ' Puedes seguir con ella o crear otra.' : ' No necesitas crear otra.'}
          </p>
        </div>
        <button type="button" className="primary big-btn" onClick={() => go(link('inicio'))}>
          Ir a mi cuenta
        </button>
        {ctx.accounts && <AccountSwitcher accounts={ctx.accounts} busy={ctx.busy} />}
      </div>
    );
  // One column: the sign-up form, and under it the way back to an account this phone already has.
  return (
    <div className="stack">
      <Registro ctx={ctx} role="nieta" profile={p} hasClabe={state.hasBank} onDone={done} onCancel={() => go(link('inicio'))} />
      {ctx.accounts && <OtherAccounts ctx={ctx} />}
    </div>
  );
}

/// On the sign-up form of an account with no @username: "¿Ya tienes cuenta?" and the accounts of this device.
function OtherAccounts({ ctx }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="other-accounts">
      {open ? (
        <AccountSwitcher accounts={ctx.accounts} busy={ctx.busy} />
      ) : (
        <button type="button" className="other-accounts-btn" onClick={() => setOpen(true)}>
          <Icon name="user" size={18} />
          <span>
            <strong>¿Ya tienes una cuenta en este teléfono?</strong>
            <small>Toca aquí para usarla en lugar de crear otra.</small>
          </span>
          <Icon name="chevron" size={16} />
        </button>
      )}
    </div>
  );
}

// The welcome screen's moving background: soft gold light and a floating network like the Iris mark.
// Points of a 400 x 800 field and the pairs joined by a line. Colors come from the theme (--bd-*), so it fits the
// light and the dark mode; with "reduce motion" on it stays still (styles.css).
const BD_NODES = [
  [40, 90], [150, 40], [290, 70], [370, 160], [230, 170], [90, 230], [330, 290], [170, 320], [40, 400],
  [260, 420], [370, 480], [120, 520], [220, 590], [340, 640], [60, 680], [180, 740], [310, 770],
];
const BD_LINKS = [
  [0, 1], [1, 2], [2, 3], [1, 4], [2, 4], [0, 5], [4, 5], [3, 6], [4, 6], [5, 7], [6, 7], [5, 8], [7, 9], [6, 9],
  [9, 10], [8, 11], [9, 11], [11, 12], [10, 13], [12, 13], [11, 14], [12, 15], [14, 15], [13, 16], [15, 16], [7, 11],
];

function WelcomeBackdrop() {
  return (
    <div className="welcome-bg" aria-hidden="true">
      <span className="bd-blob a" />
      <span className="bd-blob b" />
      <span className="bd-blob c" />
      <svg className="bd-net" viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice">
        <g className="bd-lines">
          {BD_LINKS.map(([a, b]) => (
            <line key={`${a}-${b}`} x1={BD_NODES[a][0]} y1={BD_NODES[a][1]} x2={BD_NODES[b][0]} y2={BD_NODES[b][1]} />
          ))}
        </g>
        <g className="bd-nodes">
          {BD_NODES.map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 4 : 3} style={{ animationDelay: `${(i * 0.37) % 4}s` }} />
          ))}
        </g>
      </svg>
    </div>
  );
}

function HostHome({ state, busy, ready, session, profile, accounts, request, onPick, onLogin, onCreate, onAdd, onLogout, onDemo, onExit, onOps }) {
  const rate = homeRate(state);
  return (
    <>
    <WelcomeBackdrop />
    <main className="single slide-fwd welcome-main">
      <div className="welcome">
        <div className="welcome-hero">
          <img src={`${import.meta.env.BASE_URL}iris-mark.png`} alt="" className="welcome-mark" />
          <h1>Iris</h1>
          <p>Envía dólares, llegan pesos. En segundos y sin comisión.</p>
          {rate > 0n && (
            <div className="rate-pill">
              Hoy: <strong>1 USD = {ch.fmtFx(rate)} MXN</strong>
            </div>
          )}
        </div>
        {!ready && <p className="bad">Falta la dirección del contrato en esta versión de la app.</p>}
        {request && (
          <div className="notice-soft with-icon cobro-banner">
            <Icon name="send" size={18} />
            <span>
              <strong>@{request.key}</strong> te pide {request.amount ? <strong>{ch.fmtUSD(ch.parseUnits(request.amount, 18))}</strong> : 'dinero'}.{' '}
              {onLogin ? 'Inicia sesión para enviárselo.' : 'Toca «Enviar dinero».'}
            </span>
          </div>
        )}
        {onLogin && <SessionCard session={session} profile={profile} accounts={accounts} busy={busy} ready={ready} onLogin={onLogin} onCreate={onCreate} onAdd={onAdd} onLogout={onLogout} />}
        <button className="action-card" disabled={!!busy || !ready} onClick={() => onPick('abuelita')}>
          <span className="action-icon send">
            <Icon name="send" />
          </span>
          <span className="action-text">
            <strong>Enviar dinero</strong>
            <small>Desde EE. UU. con Zelle</small>
          </span>
          <Icon name="chevron" size={18} />
        </button>
        <button className="action-card" disabled={!!busy || !ready} onClick={() => onPick('nieta')}>
          <span className="action-icon receive">
            <Icon name="receive" />
          </span>
          <span className="action-text">
            <strong>Recibir dinero</strong>
            <small>A tu cuenta en México por SPEI</small>
          </span>
          <Icon name="chevron" size={18} />
        </button>
        <TrustRow />
        {onDemo && <Permisos />}
        <Ayuda />
        {onDemo && (
          <button className="link" onClick={onDemo}>
            Usar cuenta de demo
          </button>
        )}
        {onOps && (
          <button className="link" onClick={onOps}>
            Operación: demo dividida y cajeros
          </button>
        )}
        {onExit && (
          <button type="button" className="exit-link" onClick={onExit}>
            Salir de la app
          </button>
        )}
        <ThemePicker />
        <LanguagePicker />
        <small className="muted center">build {__BUILD__}</small>
      </div>
    </main>
    </>
  );
}

/// Inside the Polkadot App: what the app will ask for, before it asks.
function Permisos() {
  const items = [
    ['user', 'Conectar tu cuenta', 'Para saber a quién enviar y a quién pagar. Iris nunca ve tus llaves.'],
    ['bolt', 'Permiso de gas', 'Para que la red procese tus movimientos sin que pagues nada. Si dices que no, te lo volvemos a pedir al mover dinero.'],
    ['shield', 'Firmar cada movimiento', 'Tú apruebas cada envío en tu teléfono. Si cancelas, no se mueve nada.'],
    ['eye', 'Guardar tu foto (opcional)', 'Solo si eliges una foto de perfil: la Polkadot App la guarda por ti.'],
  ];
  return (
    <details className="help permisos">
      <summary>¿Qué permisos te pedirá la Polkadot App?</summary>
      <ul className="perm-list">
        {items.map(([icon, title, text]) => (
          <li key={title}>
            <span className="perm-icon">
              <Icon name={icon} size={18} />
            </span>
            <span>
              <strong>{title}</strong>
              <small>{text}</small>
            </span>
          </li>
        ))}
      </ul>
      <small className="muted">Puedes decir que no: Iris te explica qué pasó y puedes volver a intentarlo cuando quieras.</small>
    </details>
  );
}

function TrustRow() {
  return (
    <div className="trust">
      <div>
        <Icon name="percent" size={18} />
        <span>0% comisión</span>
      </div>
      <div>
        <Icon name="bolt" size={18} />
        <span>Llega en segundos</span>
      </div>
      <div>
        <Icon name="shield" size={18} />
        <span>Reglas públicas</span>
      </div>
    </div>
  );
}

/// Home dashboard after opening the app: greeting, balance/rate card, quick actions, send-again, recent activity.
function Inicio({ ctx, roles, link, start, onExit }) {
  const { c, state } = ctx;
  const [role, setRole] = useState(roles.includes(homeRole) ? homeRole : roles[0]);
  const me = c.addr[role];
  const profile = state.profiles[role];
  const sender = role === 'abuelita';
  const changes = `${state.nextId}:${state.transfers.map((t) => t.status).join('')}`;
  const list = useMovements(c, me, 20, changes);
  const rows = list ?? [];
  const name = useNames(c, rows.flatMap((t) => [t.sender, t.recipient]));
  const rate = homeRate(state);
  const book = useContacts(me);
  const [hidden, toggleHidden] = useHideBalance();
  const seen = new Set(LS.get(seenKey(me)) ?? []);
  const unread = list ? notificationsFor(list, me, (a) => a).filter((n) => !seen.has(notifSig(n))).length : 0;
  const incoming = rows.find((t) => !isInv(t) && t.recipient === me && ['Reserved', 'Assigned'].includes(t.statusName));
  // Unique recent recipients, for one-tap "send again".
  const recent = [...new Map(rows.filter((t) => !isInv(t) && t.sender === me).map((t) => [t.recipient, t])).keys()].slice(0, 4);
  const sentMonth = rows
    .filter((t) => !isInv(t) && t.sender === me && t.statusName !== 'Expired' && new Date(Number(t.createdAt) * 1000).getMonth() === new Date().getMonth())
    .reduce((s, t) => s + t.amountUSD, 0n);

  const sendTo = (username) => {
    pendingRecipient = username;
    location.hash = link('enviar');
  };
  // Saved contacts first, then recent recipients not saved yet.
  const recentUsers = recent.map((a) => name(a)).filter((n) => n.startsWith('@')).map((n) => n.slice(1));
  const people = [
    ...book.list.map((x) => ({ key: x.key, label: x.alias })),
    ...recentUsers.filter((u) => !book.has(u)).map((u) => ({ key: u, label: `@${u}` })),
  ].slice(0, 8);
  const actions = sender
    ? [
        ['enviar', 'Enviar', 'send'],
        ['contactos', 'Contactos', 'user'],
        ['movimientos', 'Movimientos', 'list'],
      ]
    : [
        ['recibido', 'Cobrar', 'qr'],
        ['movimientos', 'Movimientos', 'list'],
        ['perfil', 'Perfil', 'user'],
      ];

  return (
    <div className="stack home">
      {roles.length > 1 && (
        <div className="chips" role="tablist" aria-label="Ver como">
          {roles.map((r) => (
            <button key={r} role="tab" aria-selected={r === role} className={r === role ? 'on' : ''} onClick={() => ((homeRole = r), setRole(r))}>
              {HOME_ROLE_ES[r]}
            </button>
          ))}
        </div>
      )}

      <div className="greet">
        <a href={`#${link('perfil')}`} aria-label="Mi perfil">
          <Avatar profile={profile} size={46} />
        </a>
        <div>
          <small className="muted">{sender ? 'Cuenta para enviar · EE. UU.' : 'Cuenta para recibir · México'}</small>
          <h2>¡Hola!</h2>
        </div>
        <a className="bell" href={`#${link('avisos')}`} aria-label={unread ? `Avisos: ${unread} nuevos` : 'Avisos'}>
          <Icon name="bell" size={22} />
          {unread > 0 && <span className="badge">{unread > 9 ? '9+' : unread}</span>}
        </a>
      </div>

      {!profile.username && (
        <a className="cta" href={`#${link('perfil')}`}>
          <span>
            <strong>Crea tu cuenta en 1 minuto</strong>
            <small>Elige tu @usuario para que te encuentren fácil.</small>
          </span>
          <Icon name="chevron" size={18} />
        </a>
      )}
      {!profile.username && ctx.accounts && <OtherAccounts ctx={ctx} />}

      <div className="hero-card">
        <img src={`${import.meta.env.BASE_URL}iris-mark.png`} alt="" className="hero-mark" />
        {sender ? (
          <>
            <small>Tipo de cambio de hoy</small>
            <div className="hero-amount">
              <span className="hero-fx">
                <Flag country="US" size={22} /> 1 USD =
              </span>{' '}
              <Money text={rate ? `$${ch.fmtFx(rate)}` : '—'} /> <span>MXN</span>
            </div>
            <small className="hero-sub">Enviado este mes: {ch.fmtUSD(sentMonth)} · Comisión $0.00</small>
            <a className="hero-btn" href={`#${link('enviar')}`}>
              <Icon name="send" size={18} /> Enviar dinero
            </a>
          </>
        ) : (
          <>
            <small>
              Saldo disponible <Simulado />
              <button type="button" className="eye-btn" onClick={toggleHidden} aria-label={hidden ? 'Mostrar saldo' : 'Ocultar saldo'} title={hidden ? 'Mostrar saldo' : 'Ocultar saldo'}>
                <Icon name={hidden ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </small>
            <div className="hero-amount">
              {hidden ? <span className="hidden-amount">$ •••••</span> : <Money text={ch.fmtMXN(state.mxnBalance).replace(' MXN', '')} />} <span><Flag country="MX" size={20} /> MXN</span>
            </div>
            <small className="hero-sub">
              {myClabe(ctx, role) ? maskClabe(myClabe(ctx, role)) : state.hasBank ? 'Cuenta registrada · cifrada' : 'Agrega tu CLABE o tarjeta para recibir'}
            </small>
            <a className="hero-btn" href={`#${link('recibido')}`}>
              <Icon name="qr" size={18} /> Cobrar
            </a>
          </>
        )}
      </div>

      {incoming && (
        <a className="notice wait" href={`#${link('movimientos')}/${incoming.id}`}>
          <Loader /> Tu dinero viene en camino: {name(incoming.sender)} te envió {ch.fmtUSD(incoming.amountUSD)}
        </a>
      )}

      <div className="quick">
        {actions.map(([s, label, icon]) => (
          <a key={s} href={`#${link(s)}`} className="quick-btn">
            <span className="quick-icon">
              <Icon name={icon} />
            </span>
            {label}
          </a>
        ))}
        <a href={`#${link('ayuda')}`} className="quick-btn">
          <span className="quick-icon">
            <Icon name="help" />
          </span>
          Ayuda
        </a>
      </div>

      {c.cfg.inversa && (
        <a className="cta subtle transparency-cta" href={`#${link('eeuu')}`}>
          <span className="quick-icon">
            <Flag country="US" size={22} />
          </span>
          <span>
            <strong>{sender ? 'Recibe dólares desde México' : 'Envía dinero a EE. UU.'}</strong>
            <small>{sender ? 'Pesos por SPEI en México, dólares por Zelle aquí. Sin comisión.' : 'Pagas en pesos por SPEI y llegan dólares por Zelle. Sin comisión.'}</small>
          </span>
          <Icon name="chevron" size={18} />
        </a>
      )}
      {sender && <RecurringDue owner={me} link={link} />}
      {sender && (
        <a className="cta subtle transparency-cta" href={`#${link('programados')}`}>
          <span className="quick-icon">
            <Icon name="bell" />
          </span>
          <span>
            <strong>Envíos programados</strong>
            <small>Tu envío de cada mes, listo el día que elijas.</small>
          </span>
          <Icon name="chevron" size={18} />
        </a>
      )}

      <a className="cta subtle transparency-cta" href={`#${link('transparencia')}`}>
        <span className="quick-icon">
          <Icon name="shield" />
        </span>
        <span>
          <strong>Reglas públicas, números en vivo</strong>
          <small>Cuánto se ha enviado, cuánto se ahorró y quién responde por tu dinero.</small>
        </span>
        <Icon name="chevron" size={18} />
      </a>

      {sender && (
        <section className="screen section">
          <div className="section-head">
            <h3>Tus contactos</h3>
            <a href={`#${link('contactos')}`}>Administrar</a>
          </div>
          <div className="contacts">
            <a className="contact" href={`#${link('contactos')}`}>
              <span className="avatar add" style={{ width: 48, height: 48 }}>+</span>
              <small>Agregar</small>
            </a>
            {people.map((p) => (
              <button key={p.key} type="button" className="contact" onClick={() => sendTo(p.key)}>
                <Avatar profile={{ name: p.label.replace(/^@/, '') }} size={48} />
                <small>{p.label}</small>
              </button>
            ))}
          </div>
          {people.length === 0 && <small className="muted">Guarda a quien le envías seguido para mandarle dinero en un toque.</small>}
        </section>
      )}

      <section className="screen section">
        <div className="section-head">
          <h3>Actividad reciente</h3>
          <a href={`#${link('movimientos')}`}>Ver todo</a>
        </div>
        {list === null && <Skeleton rows={3} />}
        {list && rows.length === 0 && (
          <Empty icon="inbox" title="Aún no hay movimientos" hint={sender ? 'Haz tu primer envío: llega en minutos y sin comisión.' : 'Comparte tu QR o tu @usuario para que te envíen.'} />
        )}
        <ul className="moves">
          {rows.slice(0, 3).map((t) => (
            <MoveItem key={ch.moveKey(t)} t={t} me={me} name={name} href={`#${link('movimientos')}/${ch.moveKey(t)}`} />
          ))}
        </ul>
      </section>

      <TrustRow />

      <div className="home-footer">
        <a href={`#${start}`}>
          <Icon name="home" size={18} /> Menú de inicio
        </a>
        <button type="button" onClick={onExit}>
          Salir de la app
        </button>
      </div>
    </div>
  );
}

function Ayuda({ open }) {
  return (
    <details className="help" open={open}>
      <summary>¿Cómo se usa? ¿Cómo funciona?</summary>
      <h3>Cómo se usa</h3>
      <ol>
        <li>
          <strong>Quien recibe</strong> entra a "Recibir dinero" y crea su cuenta una sola vez: usuario, nombre y CLABE, con una sola firma. Ahí ve su código QR.
        </li>
        <li>
          <strong>Quien envía</strong> entra a "Enviar dinero", escribe el alias (o escanea el QR) y el monto. Para probar ya, usa el alias <strong>ruben</strong>, que ya está registrado.
        </li>
        <li>Toca "Pagar por Zelle" y firma. En segundos el receptor ve sus pesos y toca "Recibí".</li>
      </ol>
      <h3>Cómo funciona</h3>
      <ul>
        <li>
          <strong>Cajeros:</strong> personas de la comunidad con cuenta de banco. Dejan una garantía en dólar digital dentro del contrato y publican su tipo de cambio.
        </li>
        <li>
          <strong>Cajera US</strong> recibe tu Zelle y confirma. <strong>Cajero MX</strong> hace el SPEI al receptor. Ganan solo el margen del tipo de cambio, con un tope bajo la referencia de Banxico.
        </li>
        <li>
          <strong>El contrato</strong> elige al cajero con mejor precio, congela su garantía antes de que pagues y solo la libera cuando el receptor confirma. Cobra 0%.
        </li>
        <li>
          <strong>Dólar digital:</strong> lo único que cruza la frontera. Si un cajero no cumple, su garantía responde y pierde reputación.
        </li>
      </ul>
      <small className="muted">
        Zelle y SPEI son <Simulado /> en esta demo.
      </small>
    </details>
  );
}

/// Small, quiet spinner for reads and inline waits (loading the app, reading history…).
function Loader({ label, big }) {
  return (
    <span className={`loader${big ? ' big' : ''}`} role="status">
      <span className="spinner" aria-hidden="true" />
      {label && <span>{label}</span>}
    </span>
  );
}

/// Full-screen loading screen shown ONLY while a movement is being signed and confirmed on-chain
/// (pay, confirm, SPEI, sign-up…). It is the only place with the chomper eating dots.
/// Loading chomper: a white Pac-Man with a black outline travels along a track eating white pellets.
/// Canvas + requestAnimationFrame with delta time, so the speed is the same on 60 and 120 Hz screens, and drawn at
/// devicePixelRatio so the outlines stay sharp. The mouth is synced to the pellets: fully open halfway between two,
/// closed right on top of one. Eaten pellets pop back in behind it, and it wraps from the right edge to the left one.
const PAC_MAX_MOUTH = 0.28 * Math.PI;

const easeOutBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;

function PacLoader() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const s = { w: 0, h: 0, r: 26, pellet: 6, n: 5, spacing: 60, x: 0, last: 0, raf: 0 };

    const resize = () => {
      const w = Math.max(200, canvas.clientWidth);
      const h = Math.max(60, canvas.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const prev = s.w;
      s.w = w;
      s.h = h;
      s.r = Math.min(30, h * 0.34);
      s.pellet = s.r * 0.2;
      // A whole number of pellets that divides the width exactly, so the loop has no seam.
      s.n = Math.max(4, Math.round(w / (s.r * 2.45)));
      s.spacing = w / s.n;
      s.x = prev ? (s.x / prev) * w : s.spacing * 0.25;
    };

    const pac = (x, y, mouth) => {
      const a = Math.max(0.001, mouth);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, s.r, a, Math.PI * 2 - a, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };

    const draw = () => {
      const { w, h, x, r, n, spacing } = s;
      const y = h / 2;
      ctx.clearRect(0, 0, w, h); // transparent: the loading screen's own background shows through (light and dark)
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#000000';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Pellets first, so each one disappears inside the mouth as it closes.
      const hideFor = Math.max(r * 2.2, w * 0.22);
      const popFor = Math.max(r * 2, w * 0.14);
      ctx.lineWidth = r >= 26 ? 2.6 : 2.2;
      for (let i = 0; i < n; i++) {
        const px = (i + 0.5) * spacing;
        const ahead = (((px - x) % w) + w) % w; // distance still to travel to this pellet
        const behind = w - ahead; // distance travelled since eating it
        let scale = 1;
        if (behind < hideFor) scale = 0;
        else if (behind < hideFor + popFor) scale = Math.max(0, easeOutBack((behind - hideFor) / popFor));
        if (scale <= 0.01) continue;
        ctx.beginPath();
        ctx.arc(px, y, s.pellet * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Mouth: closed on a pellet center, wide open halfway to the next one.
      const openness = 0.5 * (1 - Math.cos(((x - spacing * 0.5) / spacing) * Math.PI * 2));
      const mouth = PAC_MAX_MOUTH * openness;
      ctx.lineWidth = r >= 26 ? 3.2 : 2.8;
      const margin = r + 4;
      pac(x, y, mouth);
      if (x + margin > w) pac(x - w, y, mouth); // leaving on the right: also entering on the left
      if (x - margin < 0) pac(x + w, y, mouth);
    };

    const frame = (now) => {
      if (!s.last) s.last = now;
      const dt = Math.min(Math.max((now - s.last) / 1000, 0), 0.05); // no jump after the tab was in the background
      s.last = now;
      s.x = (s.x + s.w * 0.62 * dt) % s.w; // crosses the track in ~1.6 s
      draw();
      s.raf = requestAnimationFrame(frame);
    };

    resize();
    if (still) {
      s.x = s.spacing * 0.35; // reduced motion: one still frame, mouth half open
      draw();
    } else {
      s.raf = requestAnimationFrame(frame);
    }
    const onResize = () => (resize(), draw());
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(s.raf);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return <canvas ref={ref} className="pac-canvas" aria-hidden="true" />;
}

function BusyOverlay({ title, hint }) {
  return (
    <div className="loading-screen" role="alertdialog" aria-live="polite" aria-label={title}>
      <div className="ls-inner">
        <PacLoader />
        <h2>{title}…</h2>
        <p className="muted">{hint}</p>
        <small className="ls-note">No cierres la app. Esto tarda unos segundos.</small>
      </div>
    </div>
  );
}

function Phone({ title, children }) {
  return (
    <section className="phone">
      <div className="phone-title">{title}</div>
      {children}
    </section>
  );
}

function Simulado() {
  return <span className="sim">SIMULADO</span>;
}

function TxLink({ ctx, hash, label = 'Ver en explorador' }) {
  if (!hash) return null;
  const url = ctx.txUrl(hash);
  return url ? (
    <a className="tx" href={url} target="_blank" rel="noreferrer">
      {label} ↗
    </a>
  ) : (
    <span className="tx">tx {short(hash)}</span>
  );
}

// ---------- Enviar (sender) ----------

// ---------- shared UI bits for a banking-app feel ----------

/// Small drawn flags (Windows does not render flag emojis).
function Flag({ country, size = 20 }) {
  const h = Math.round((size * 2) / 3);
  if (country === 'US')
    return (
      <svg className="flag" width={size} height={h} viewBox="0 0 30 20" aria-hidden="true">
        <rect width="30" height="20" fill="#fff" />
        {[0, 2, 4, 6, 8, 10, 12].map((i) => (
          <rect key={i} y={(i * 20) / 13} width="30" height={20 / 13} fill="#B22234" />
        ))}
        <rect width="13" height={(7 * 20) / 13} fill="#3C3B6E" />
      </svg>
    );
  return (
    <svg className="flag" width={size} height={h} viewBox="0 0 30 20" aria-hidden="true">
      <rect width="10" height="20" fill="#006847" />
      <rect x="10" width="10" height="20" fill="#fff" />
      <rect x="20" width="10" height="20" fill="#CE1126" />
      <circle cx="15" cy="10" r="2.6" fill="#8C6A2F" />
    </svg>
  );
}

/// "$1,674.59" with the cents smaller, like banking apps. `text` is an already formatted amount.
function Money({ text, className = '' }) {
  const m = /^(.*?)([.,]\d{2})(\D*)$/.exec(text ?? '');
  if (!m) return <span className={`money ${className}`}>{text}</span>;
  return (
    <span className={`money ${className}`}>
      {m[1]}
      <span className="cents">{m[2]}</span>
      {m[3]}
    </span>
  );
}

/// Animates a number from its previous value to the new one (respects reduced motion).
function useCountUp(target, ms = 450) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !Number.isFinite(target) || !Number.isFinite(from.current)) {
      from.current = target;
      return setV(target);
    }
    const start = performance.now();
    const a = from.current;
    let raf;
    const step = (t) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

// Last movements read per account, so going back to a screen shows its list at once (no skeleton flash) while the
// fresh copy loads underneath.
const moveCache = new Map();

/// Movement history of `me` (newest first), refreshed whenever `changes` changes. null only the first time.
function useMovements(c, me, limit, changes) {
  const key = `${me}:${limit ?? 'all'}`;
  const [got, setGot] = useState(() => ({ key, list: moveCache.get(key) ?? null }));
  useEffect(() => {
    let alive = true;
    ch.getMovements(c, me, limit ? { limit } : undefined)
      .then((l) => {
        moveCache.set(key, l);
        if (alive) setGot({ key, list: l });
      })
      .catch(() => alive && setGot((g) => ({ key, list: g.key === key && g.list ? g.list : [] })));
    return () => {
      alive = false;
    };
  }, [c, me, key, limit, changes]);
  return got.key === key ? got.list : (moveCache.get(key) ?? null);
}

/// Light haptic tap (Android browsers; iPhone browsers ignore it).
const haptic = (pattern = 12) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {}
};

const fmtMXNnum = (n) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

// ---------- Enviar (sender): amount → recipient → review → confirm → success ----------

const SEND_STEPS = [
  ['monto', 'Monto'],
  ['para', 'Destinatario'],
  ['revisar', 'Revisar'],
];
const QUICK_AMOUNTS = ['50', '100', '200', '500'];

/// step/goStep come from the route (#enviar, #enviar/para, #enviar/revisar) so the phone's back gesture moves
/// between steps. Without them (demo split view) the steps live in local state.
function Enviar({ ctx, link, step: routeStep, goStep }) {
  const { c, state, busy, run, now } = ctx;
  const book = useContacts(c.addr.abuelita);
  const recurring = useRecurring(c.addr.abuelita);
  const [repeat, setRepeat] = useState(false);
  const [localStep, setLocalStep] = useState('monto');
  const [key, setKey] = useState(() => {
    const picked = pendingRecipient;
    pendingRecipient = null;
    pendingCobro = null; // the request is now in the form
    return picked ?? '';
  });
  const [skipSignup, setSkipSignup] = useState(false);
  const [to, setTo] = useState(null); // profile of whoever the key belongs to
  const [owner, setOwner] = useState(null); // address the key resolves to (ZERO if nobody)
  const [amount, setAmount] = useState(() => {
    const asked = pendingAmount;
    pendingAmount = null;
    return asked || '100';
  });
  const [q, setQ] = useState(null);
  const [dismissed, setDismissed] = useState(0n);
  const [scanning, setScanning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const typed = parseAmount(amount);
  const tooSmall = !!typed && typed < ch.parseUnits(String(ch.MIN_SEND_USD), 18);
  const amountWei = tooSmall ? null : typed;

  // Quote depends only on the amount; the recipient check only on the key.
  useEffect(() => {
    let alive = true;
    if (!amountWei) return setQ(null);
    ch.quote(c, amountWei)
      .then((x) => alive && setQ(x))
      .catch(() => alive && setQ(null));
    return () => {
      alive = false;
    };
  }, [c, amount, state?.nextId, state?.mx.locked, state?.us.locked]);
  useEffect(() => {
    let alive = true;
    setOwner(null);
    setTo(null);
    if (!key) return;
    ch.resolveKey(c, key)
      .then(async (o) => {
        if (!alive) return;
        setOwner(o);
        if (o !== ZERO) {
          const p = await ch.getProfile(c, o);
          if (alive) setTo(p);
        }
      })
      .catch(() => alive && setOwner(ZERO));
    return () => {
      alive = false;
    };
  }, [c, key]);

  const received = useCountUp(q?.amountMXN ? Number(ch.formatUnits(q.amountMXN, 18)) : 0);

  // A real user inside the Polkadot App without a profile gets the guided sign-up first (they can skip it).
  if (c.host?.abuelita && !state.profiles.abuelita.username && !skipSignup)
    return <Registro ctx={ctx} role="abuelita" profile={state.profiles.abuelita} onSkip={() => setSkipSignup(true)} />;

  const current = state.transfers.find((t) => t.sender === c.addr.abuelita && t.id > dismissed);
  if (current)
    return (
      <EnvioEnCurso
        ctx={ctx}
        t={current}
        link={link}
        toProfile={to}
        onNew={() => {
          setDismissed(current.id);
          setKey('');
          goStep ? goStep('monto') : setLocalStep('monto');
        }}
      />
    );

  const keyOk = !!owner && owner !== ZERO && owner !== c.addr.abuelita;
  const noCashier = !!q && (q.us === ZERO || q.mx === ZERO);
  const amountOk = !!amountWei && !!q && !noCashier;
  const maxNow = ch.marketMax(state.market);
  const effRate = q?.amountMXN && amountWei ? (q.amountMXN * ch.RATE_SCALE) / amountWei : 0n;
  // What the cashier earns, shown next to the Banxico reference: the fee is $0, the margin is visible.
  const ref = state.referenceRate ?? 0n;
  const margin = ch.marginBps(effRate, ref);
  const saving = amountWei && ref > 0n ? ch.savingVsTraditional(amountWei, margin) : [0n, 0n];

  // Never show a step whose inputs are missing (e.g. opened #enviar/revisar directly).
  let step = routeStep ?? localStep;
  if (step === 'revisar' && !keyOk) step = 'para';
  if (step !== 'monto' && !amountOk) step = 'monto';
  const go = (s) => {
    haptic(8);
    goStep ? goStep(s) : setLocalStep(s);
  };
  const idx = SEND_STEPS.findIndex(([s]) => s === step);
  const toName = to?.name || (to?.username ? `@${to.username}` : `@${key}`);

  const send = async () => {
    setConfirming(false);
    const hash = await run('Enviando tu dinero', async () => {
      await bio.verifyBiometric(c.addr.abuelita); // only if "Confirmar con huella o rostro" is on
      return ch.send(c, 'abuelita', 'remesa', 'reserve', [key, amountWei]);
    });
    if (!hash) return;
    haptic([15, 60, 25]);
    // Monthly transfers: this one counts for this month, and "Repetir cada mes" adds it.
    let list = rec.markDone(recurring.list, key);
    if (repeat) list = rec.addRecurring(list, { key, amount, day: rec.dayFor() });
    recurring.save(list);
  };

  return (
    <div className="screen send-flow">
      <div className="send-head">
        {idx > 0 && !goStep && (
          <button type="button" className="icon-btn" aria-label="Paso anterior" onClick={() => go(SEND_STEPS[idx - 1][0])}>
            ‹
          </button>
        )}
        <div className="steps" aria-label={`Paso ${idx + 1} de 3`}>
          {SEND_STEPS.map(([s, label], i) => (
            <div key={s} className={`step${i < idx ? ' done' : ''}${i === idx ? ' now' : ''}`}>
              <span className="bar-fill" />
              <small>{label}</small>
            </div>
          ))}
        </div>
      </div>

      <div key={step} className={`step-body slide-${goStep ? navDir : 'fwd'}`}>
        {step === 'monto' && (
          <>
            <h2>¿Cuánto quieres enviar?</h2>
            <div className="fx-card">
              <label className="fx-row">
                <span className="fx-label">Tú envías</span>
                <span className="fx-line">
                  <span className="fx-prefix">$</span>
                  <input
                    className="fx-input"
                    inputMode="decimal"
                    autoFocus
                    value={ch.showAmount(amount)}
                    onChange={(e) => setAmount(ch.cleanAmount(e.target.value))}
                    aria-label="Monto en dólares"
                  />
                  <span className="fx-cur">
                    <Flag country="US" /> USD
                  </span>
                </span>
              </label>
              <div className="fx-sep">
                <span className="fx-rate">
                  {effRate ? `1 USD = ${ch.fmtFx(effRate)} MXN` : '—'} · <span className="ok">Comisión $0</span>
                </span>
                {effRate > 0n && ref > 0n && (
                  <span className="fx-ref">
                    Banxico hoy: {ch.fmtFx(ref)} · el cajero gana {ch.fmtPct(margin)}
                  </span>
                )}
              </div>
              <div className="fx-row">
                <span className="fx-label">Recibe</span>
                <span className="fx-line">
                  <Money text={q?.amountMXN && !noCashier ? fmtMXNnum(received) : '$0.00'} className="fx-out" />
                  <span className="fx-cur">
                    <Flag country="MX" /> MXN
                  </span>
                </span>
              </div>
            </div>
            <div className="amount-chips">
              {QUICK_AMOUNTS.map((a) => (
                <button key={a} type="button" className={amount === a ? 'on' : ''} onClick={() => (haptic(6), setAmount(a))}>
                  ${a}
                </button>
              ))}
            </div>
            {q?.amountMXN > 0n && !noCashier && ref > 0n && saving[1] > 0n && (
              <small className="compare-hint">
                <Icon name="bolt" size={14} /> Tu familia recibe hasta <strong>{ch.fmtMXN(q.amountMXN - ch.traditionalMXN(amountWei, ref)[1])}</strong> más que con un envío tradicional.
              </small>
            )}
            {tooSmall && <small className="bad">El mínimo por envío es {ch.fmtUSD(ch.parseUnits(String(ch.MIN_SEND_USD), 18))}.</small>}
            {amount && !typed && <small className="bad">Escribe un monto válido, por ejemplo 100.</small>}
            {noCashier && amountWei && (
              <small className="bad">
                Ningún cajero puede atender {ch.fmtUSD(amountWei)} ahora.
                {maxNow > 0n && amountWei > maxNow && <> El máximo por envío es {ch.fmtUSD(maxNow)}. Puedes dividirlo en varios envíos.</>}
              </small>
            )}
            <button type="button" className="primary big-btn" disabled={!amountOk} onClick={() => go('para')}>
              Continuar
            </button>
          </>
        )}

        {step === 'para' && (
          <>
            <h2>¿A quién le envías?</h2>
            <label className="search-field">
              <Icon name="user" size={18} />
              <input
                value={key}
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Escribe su @usuario"
                onChange={(e) => setKey(e.target.value.trim().replace(/^@/, '').toLowerCase())}
                aria-label="Usuario de quien recibe"
              />
              <button type="button" className="icon-btn" aria-label="Escanear QR" title="Escanear QR" onClick={() => setScanning(!scanning)}>
                <Icon name="qr" size={18} />
              </button>
            </label>
            {scanning && (
              <QrScanner
                onResult={(k, asked) => {
                  setKey(k);
                  if (asked) setAmount(asked);
                  setScanning(false);
                  haptic(10);
                }}
                onClose={() => setScanning(false)}
              />
            )}
            {key && owner === ZERO && <small className="bad">No encontramos a @{key}. Revisa que esté bien escrito.</small>}
            {key && owner === c.addr.abuelita && <small className="bad">Ese usuario eres tú.</small>}
            {keyOk && (
              <div className="pick-card">
                <Avatar profile={to ?? { username: key }} size={44} />
                <span className="move-main">
                  <strong className="move-title">{toName}</strong>
                  <small className="muted">@{to?.username || key}</small>
                </span>
                <span className="ok pick-check" aria-hidden="true">
                  ✓
                </span>
              </div>
            )}
            {keyOk && !book.has(key) && (
              <button type="button" className="link small save-contact" onClick={() => book.add({ key, alias: to?.name || `@${key}` })}>
                + Guardar en mis contactos
              </button>
            )}

            {book.list.length > 0 && (
              <>
                <h3>Tus contactos</h3>
                <ul className="contact-list pickable">
                  {book.list.map((x) => (
                    <li key={x.key}>
                      <button type="button" className={`contact-row${x.key === key ? ' on' : ''}`} onClick={() => (haptic(6), setKey(x.key))}>
                        <Avatar profile={{ name: x.alias.replace(/^@/, '') }} size={40} />
                        <span className="move-main">
                          <strong className="move-title">{x.alias}</strong>
                          <small className="muted">@{x.key}</small>
                        </span>
                        <Icon name="chevron" size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {book.list.length === 0 && link && (
              <a className="cta subtle" href={`#${link('contactos')}`}>
                <span>
                  <strong>Guarda a tus contactos</strong>
                  <small>Para enviarles dinero en un toque.</small>
                </span>
                <Icon name="chevron" size={18} />
              </a>
            )}
            <button type="button" className="primary big-btn" disabled={!keyOk} onClick={() => go('revisar')}>
              Continuar
            </button>
          </>
        )}

        {step === 'revisar' && (
          <>
            <h2>Revisa tu envío</h2>
            <div className="review-hero">
              <Avatar profile={to ?? { username: key }} size={56} />
              <small className="muted">{toName} recibe</small>
              <Money text={ch.fmtMXN(q.amountMXN).replace(' MXN', '')} className="review-amount" />
              <span className="fx-cur">
                <Flag country="MX" /> MXN
              </span>
            </div>
            <div className="card review">
              <div className="row">
                <span>Tú envías</span>
                <strong>{ch.fmtUSD(amountWei)}</strong>
              </div>
              <div className="row">
                <span>Tipo del cajero</span>
                <span>1 USD = {ch.fmtFx(effRate)} MXN</span>
              </div>
              {ref > 0n && (
                <>
                  <div className="row">
                    <span>Referencia Banxico</span>
                    <span>1 USD = {ch.fmtFx(ref)} MXN</span>
                  </div>
                  <div className="row">
                    <span>Margen de los cajeros</span>
                    <span>{ch.fmtPct(margin)} (ya incluido)</span>
                  </div>
                </>
              )}
              <div className="row">
                <span>Comisión</span>
                <span className="ok">$0.00</span>
              </div>
              <div className="row total">
                <span>Total a pagar</span>
                <strong>{ch.fmtUSD(amountWei)}</strong>
              </div>
              <div className="row">
                <span>Pagas con</span>
                <span>
                  Zelle <Simulado />
                </span>
              </div>
              <div className="row">
                <span>Llega a</span>
                <span>Su cuenta en México (SPEI)</span>
              </div>
              <div className="row">
                <span>Tiempo estimado</span>
                <span>Normalmente menos de 1 minuto</span>
              </div>
            </div>
            {ref > 0n && saving[1] > 0n && <Comparador amountWei={amountWei} irisMXN={q.amountMXN} referenceRate={ref} />}
            <div className="guarantee">
              <Icon name="shield" size={18} />
              <span>Al confirmar, tu tipo de cambio queda <strong>garantizado por 15 minutos</strong> y la garantía del cajero se aparta en el contrato.</span>
            </div>
            <label className="check-row repeat-row">
              <input type="checkbox" checked={repeat || recurring.list.some((x) => x.key === key)} disabled={recurring.list.some((x) => x.key === key)} onChange={(e) => setRepeat(e.target.checked)} />
              <span>
                <strong>Repetir cada mes</strong>
                <small className="muted">
                  {recurring.list.some((x) => x.key === key)
                    ? `Ya lo tienes programado: te recordamos el día ${recurring.list.find((x) => x.key === key).day}.`
                    : `Te recordamos el día ${rec.dayFor()} de cada mes con el envío ya listo. Siempre confirmas tú.`}
                </small>
              </span>
            </label>
            <button type="button" className="primary pay big-btn" disabled={!!busy} onClick={() => (haptic(8), setConfirming(true))}>
              Enviar {ch.fmtUSD(amountWei)}
            </button>
          </>
        )}
      </div>

      {confirming && (
        <div className="sheet-backdrop" onClick={() => setConfirming(false)}>
          <div className="sheet" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
            <span className="sheet-handle" aria-hidden="true" />
            <Avatar profile={to ?? { username: key }} size={52} />
            <h2 id="confirm-title">¿Enviar {ch.fmtUSD(amountWei)}?</h2>
            <p className="muted">
              {toName} recibirá <strong className="ok">{ch.fmtMXN(q.amountMXN)}</strong> en su cuenta en México.
            </p>
            <div className="sheet-actions">
              <button type="button" className="primary pay" autoFocus onClick={send}>
                Sí, enviar
              </button>
              <button type="button" onClick={() => setConfirming(false)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Reads the recipient's "remesa:<key>" QR from the camera. jsQR decodes frames, so it works where BarcodeDetector does not (Chrome on Windows).
function QrScanner({ onResult, onClose }) {
  const video = useRef(null);
  const [msg, setMsg] = useState('Abriendo cámara…');

  useEffect(() => {
    let stream;
    let frame;
    let done = false;
    const canvas = document.createElement('canvas');
    const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (done) return;
      const v = video.current;
      if (v && v.readyState >= 2 && v.videoWidth) {
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        ctx2d.drawImage(v, 0, 0);
        const code = jsQR(ctx2d.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        if (code) {
          const r = ch.parseCobro(code.data);
          if (r && code.data.startsWith(ch.QR_PREFIX)) {
            done = true;
            return onResult(r.key, r.amount);
          }
          setMsg('Ese QR no es de Remesa.');
        }
      }
      frame = requestAnimationFrame(tick);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        stream = s;
        if (done) return;
        video.current.srcObject = s;
        video.current.play().catch(() => {});
        setMsg('Apunta al QR del receptor');
        tick();
      })
      .catch(() => setMsg('No se pudo abrir la cámara. Revisa el permiso del navegador.')) ??
      setMsg('Este navegador no permite usar la cámara (necesita https o localhost).');
    return () => {
      done = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="card scanner">
      <video ref={video} className="scanner-video" muted playsInline aria-label="Vista de la cámara para escanear el QR" />
      <small className="muted">{msg}</small>
      <button onClick={onClose}>Cancelar</button>
    </div>
  );
}

/// After sending: success hero (animated check), live status, guaranteed-rate countdown, timeline and actions.
function EnvioEnCurso({ ctx, t, link, toProfile, onNew }) {
  const { c, busy, run, now } = ctx;
  const left = Number(t.deadline) - now;
  // The US cashier of this transfer, read from the contract (a phone has no demo cashier keys).
  const us = ctx.state.market?.byAddress?.[t.cashierUS] ?? ctx.state.us;
  // Recipient's profile from the transfer itself, so the name is right even after a reload.
  const [rp, setRp] = useState(toProfile);
  useEffect(() => {
    let alive = true;
    ch.getProfile(c, t.recipient).then((p) => alive && setRp(p)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [c, t.recipient]);
  const toName = rp?.name || (rp?.username ? `@${rp.username}` : 'Tu destinatario');
  const prev = useRef(t.statusName);
  useEffect(() => {
    if (prev.current !== t.statusName && ['Paid', 'Confirmed'].includes(t.statusName)) haptic([10, 40, 10]);
    prev.current = t.statusName;
  }, [t.statusName]);

  if (t.statusName === 'Expired')
    return (
      <div className="screen send-flow">
        <div className="result-hero">
          <span className="result-icon warn" aria-hidden="true">
            !
          </span>
          <h2>La reserva caducó</h2>
          <p className="muted">No se cobró nada y la garantía del cajero se liberó. Puedes intentarlo de nuevo.</p>
        </div>
        <button className="primary big-btn" onClick={onNew}>
          Nuevo envío
        </button>
      </div>
    );

  const HERO = {
    Reserved: ['¡Envío creado!', 'Esperando que la cajera confirme tu pago por Zelle.'],
    Assigned: ['Tu dinero va en camino', 'Un cajero en México está depositando por SPEI.'],
    Paid: ['¡Depositado!', `${toName} ya tiene el dinero en su cuenta.`],
    Confirmed: ['¡Entregado!', `${toName} confirmó que recibió el dinero.`],
    Disputed: ['Envío en revisión', 'Quien recibe dice que no le llegó. Los fondos quedan congelados.'],
  };
  const [title, subtitle] = HERO[t.statusName] ?? ['Envío', ''];
  const done = ['Paid', 'Confirmed'].includes(t.statusName);
  // The contract fixes amountMXN when the MX cashier is assigned; until then show the estimate at the best MX rate.
  const estimated = !t.amountMXN;
  const mxn = t.amountMXN || (t.usdtAmount * (ctx.state.market?.mx?.rate ?? 0n)) / ch.RATE_SCALE;

  return (
    <div className="screen send-flow">
      <div className="result-hero">
        {t.statusName === 'Disputed' ? (
          <span className="result-icon warn" aria-hidden="true">
            !
          </span>
        ) : (
          <svg className={`check-anim${done ? ' done' : ''}`} viewBox="0 0 52 52" aria-hidden="true">
            <circle cx="26" cy="26" r="24" />
            <path d="M15 27l7 7 15-16" />
          </svg>
        )}
        <h2>{title}</h2>
        <p className="muted">{subtitle}</p>
        <Money text={ch.fmtMXN(mxn).replace(' MXN', '')} className="review-amount" />
        <small className="muted">
          <Flag country="MX" size={16} /> MXN{estimated ? ' aprox.' : ''} para {toName} · envío #{String(t.id)}
        </small>
      </div>

      {t.statusName === 'Reserved' &&
        (left > 0 ? (
          <div className="guarantee">
            <Icon name="shield" size={18} />
            <span>
              Tipo de cambio garantizado · <strong className="mono">{mmss(left)}</strong>
              <br />
              <small className="muted">
                Pagaste {ch.fmtUSD(t.amountUSD)} por Zelle a {us.bankInfo.replace('Zelle: ', '')} <Simulado />
              </small>
            </span>
          </div>
        ) : (
          <div className="guarantee bad-box">
            <span>La reserva venció sin confirmación de la cajera.</span>
            <button disabled={!!busy} onClick={() => run('Liberando reserva', () => ch.send(c, 'abuelita', 'remesa', 'expireReservation', [t.id]))}>
              Liberar y empezar de nuevo
            </button>
          </div>
        ))}

      <TransferClock t={t} now={now} />

      <Tracker t={t} />

      <div className="card review">
        <div className="row">
          <span>Enviaste</span>
          <span>{ch.fmtUSD(t.amountUSD)}</span>
        </div>
        <div className="row">
          <span>Recibe</span>
          <strong>{ch.fmtMXN(mxn)}{estimated ? ' aprox.' : ''}</strong>
        </div>
        <div className="row">
          <span>Comisión</span>
          <span className="ok">$0.00</span>
        </div>
      </div>

      <div className="actions">
        {link && (
          <a className="link-btn small-btn" href={`#${link('movimientos')}/${t.id}`}>
            Ver comprobante
          </a>
        )}
        {['Confirmed', 'Disputed', 'Paid'].includes(t.statusName) && (
          <button className="primary" onClick={onNew}>
            Nuevo envío
          </button>
        )}
      </div>
    </div>
  );
}

/// How long the transfer has taken, live; once deposited, how long it took. If a cashier step goes past
/// SLOW_AFTER_SECONDS (normally it takes seconds), says so plainly and what protects the money meanwhile.
function TransferClock({ t, now }) {
  const created = Number(t.createdAt);
  if (!created) return null;
  if (['Paid', 'Confirmed'].includes(t.statusName) && t.paidAt > 0n)
    return (
      <p className="clock done">
        <Icon name="bolt" size={16} /> Llegó en <strong>{ch.fmtElapsed(Number(t.paidAt) - created)}</strong>
      </p>
    );
  const started = ch.stepStartedAt(t);
  if (started === null) return null;
  const slow = now - started > ch.SLOW_AFTER_SECONDS;
  const left = Number(t.deadline) - now;
  return (
    <>
      <p className="clock">
        <Loader /> En proceso · <strong className="mono">{ch.fmtElapsed(now - created)}</strong>
      </p>
      {slow && left > 0 && (
        <div className="notice-soft with-icon" role="status">
          <Icon name="alert" size={18} />
          <span>
            {t.statusName === 'Reserved'
              ? 'La cajera está tardando más de lo normal en confirmar tu pago. Tu dinero está seguro: si no confirma a tiempo, la reserva se cancela sola y no se cobra nada.'
              : 'El cajero en México está tardando más de lo normal en depositar. Tu dinero está seguro, apartado en el contrato: si no deposita a tiempo, el envío puede pasar a otro cajero.'}
          </span>
        </div>
      )}
    </>
  );
}

/// Vertical timeline of the transfer, like a parcel tracker.
function Tracker({ t }) {
  const steps = [
    ['Reserved', 'Envío creado', 'Tu tipo de cambio quedó garantizado'],
    ['Assigned', 'Zelle confirmado', 'Un cajero en México tomó tu envío'],
    ['Paid', 'Depositado por SPEI', 'El dinero llegó a su cuenta'],
    ['Confirmed', 'Recibido', 'Quien recibe confirmó'],
  ];
  const at = t.status === 5 ? 3 : t.status; // Disputed stops after Paid
  return (
    <ol className="timeline-v">
      {steps.map(([s, label, hint], i) => {
        const cls = at >= i + 1 ? 'done' : at === i ? 'now' : '';
        return (
          <li key={s} className={cls}>
            <span className="tl-dot" aria-hidden="true" />
            <span className="tl-text">
              <strong>{label}</strong>
              <small className="muted">{hint}</small>
            </span>
          </li>
        );
      })}
      {t.statusName === 'Disputed' && (
        <li className="bad">
          <span className="tl-dot" aria-hidden="true" />
          <span className="tl-text">
            <strong>En disputa</strong>
            <small className="muted">Los fondos quedan congelados</small>
          </span>
        </li>
      )}
    </ol>
  );
}

// ---------- Cajera US (receives Zelle, releases digital dollars) ----------

function CajeroUS({ ctx }) {
  const { c, state, busy, run, now } = ctx;
  const orders = state.transfers.filter((t) => t.cashierUS === c.addr.cajeroUS && t.statusName === 'Reserved' && Number(t.deadline) > now);
  return (
    <div className="screen">
      <h2>Zelle por confirmar</h2>
      {orders.length === 0 && <p className="muted">Esperando envíos…</p>}
      {orders.map((t) => {
        return (
          <div key={String(t.id)} className="bank zelle">
            <div className="bank-head">
              Zelle · envío #{String(t.id)} <Simulado />
            </div>
            <div className="amount">{ch.fmtUSD(t.amountUSD)}</div>
            <div className="row muted">
              <span>Sueltas al confirmar</span>
              <span>{ch.fmtUSD(t.usdtAmount).replace(' USD', '')} en dólar digital</span>
            </div>
            <p className="ok">✔ Te llegó el Zelle</p>
            <button
              className="primary"
              disabled={!!busy}
              onClick={() => run('Confirmando Zelle', () => ch.send(c, 'cajeroUS', 'remesa', 'createTransfer', [t.id]))}
            >
              Ya recibí el Zelle
            </button>
            <small className="muted">La reserva vence en {mmss(Number(t.deadline) - now)}</small>
          </div>
        );
      })}
      <h3>Mi garantía y reputación</h3>
      <CashierCard ctx={ctx} role="cajeroUS" name="Chelsea" k={state.us} rateLabel="dólar digital por USD" />
      <History state={state} />
    </div>
  );
}

// ---------- Cajero MX (receives digital dollars, pays SPEI) ----------

function CajeroMX({ ctx }) {
  const { c, state } = ctx;
  const orders = state.transfers.filter((t) => t.cashierMX === c.addr.cajeroMX && t.statusName === 'Assigned');
  return (
    <div className="screen">
      <h2>Órdenes pendientes</h2>
      {orders.length === 0 && <p className="muted">Esperando órdenes…</p>}
      {orders.map((t) => (
        <SpeiCard key={String(t.id)} ctx={ctx} t={t} />
      ))}
      <h3>Mi garantía y reputación</h3>
      <CashierCard ctx={ctx} role="cajeroMX" name="Rubén" k={state.mx} rateLabel="MXN por dólar" />
      <History state={state} />
    </div>
  );
}

function History({ state }) {
  return (
    <>
      <h3>Últimos envíos</h3>
      <ul className="history">
        {state.transfers.slice(0, 6).map((t) => (
          <li key={String(t.id)}>
            #{String(t.id)} · {ch.fmtUSD(t.amountUSD)} · <span className={`st ${t.statusName}`}>{STATUS_ES[t.statusName]}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function SpeiCard({ ctx, t }) {
  const { c, busy, run, now } = ctx;
  const [phase, setPhase] = useState(null);
  const [clabe, setClabe] = useState(null); // null: reading · '' : this device cannot decrypt
  useEffect(() => {
    // The CLABE is on-chain only encrypted; this cashier device decrypts it with the network key.
    ch.bankRefOf(c, t.recipient)
      .then((ref) => ch.openClabe(ref, ctx.cfg.keys?.bank))
      .then((x) => setClabe(x ?? ''))
      .catch(() => setClabe(''));
  }, [c, t.recipient]);
  const left = Number(t.deadline) - now;

  const pay = () =>
    run('Enviando SPEI', async () => {
      setPhase('Procesando…');
      await sleep(1500);
      const folio = ch.makeFolio();
      setPhase(`Folio ${folio}`);
      await ch.send(c, 'cajeroMX', 'remesa', 'markPaid', [t.id, folio]);
    }).finally(() => setPhase(null));

  return (
    <div className="bank spei">
      <div className="bank-head">
        SPEI · orden #{String(t.id)} <Simulado />
      </div>
      <div className="row">
        <span>{clabe ? ch.accountLabel(clabe) : 'Cuenta'}</span>
        <span className="mono">{clabe === null ? '…' : (clabe && ch.showAccount(clabe)) || 'Cifrada (falta la llave de cajero)'}</span>
      </div>
      <div className="amount">{ch.fmtMXN(t.amountMXN)}</div>
      <div className="row muted">
        <span>Recibirás al confirmar</span>
        <span>{ch.fmtUSD(t.usdtAmount).replace(' USD', '')} en dólar digital</span>
      </div>
      {left > 0 ? (
        <>
          <button className="primary" disabled={!!busy} onClick={pay}>
            {phase ? <Loader label={phase} /> : 'Enviar SPEI'}
          </button>
          <small className={left < 120 ? 'bad' : 'muted'}>Plazo para pagar: {mmss(left)}</small>
        </>
      ) : (
        <>
          <p className="bad">Se venció el plazo.</p>
          <button disabled={!!busy} onClick={() => run('Reasignando', () => ch.send(c, 'abuelita', 'remesa', 'reassignOnTimeout', [t.id]))}>
            Reasignar a otro cajero
          </button>
        </>
      )}
    </div>
  );
}

/// "Máximo por envío" row with an inline editor. Raising it above the collateral tops the collateral up first.
function MaxEditor({ ctx, role, k }) {
  const { c, busy, run } = ctx;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [step, setStep] = useState(null);
  const wei = parseAmount(value);
  const extra = wei && wei > k.collateral ? wei - k.collateral : 0n;

  if (!editing)
    return (
      <div className="row">
        <span>Máximo por envío</span>
        <span>
          {ch.fmtUSD(k.maxAmount)}{' '}
          <button type="button" className="link small" onClick={() => (setValue(ch.formatUnits(k.maxAmount, 18)), setEditing(true))}>
            Cambiar
          </button>
        </span>
      </div>
    );

  const save = async (e) => {
    e.preventDefault();
    const tx = await run('Cambiando el máximo por envío', () => ch.setCashierMax(c, role, wei, setStep));
    setStep(null);
    if (tx) setEditing(false);
  };
  return (
    <form className="max-editor" onSubmit={save}>
      <label>
        Nuevo máximo por envío (USD)
        <input autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      {!wei && value && <small className="bad">Escribe un monto válido.</small>}
      {extra > 0n && (
        <small className="muted">
          Tu garantía ({ch.fmtUSD(k.collateral)}) debe cubrir el máximo: se agregarán {ch.fmtUSD(extra)} <Simulado />
        </small>
      )}
      {step && <Loader label={step} />}
      <div className="actions">
        <button type="button" onClick={() => setEditing(false)}>
          Cancelar
        </button>
        <button type="submit" className="primary" disabled={!!busy || !wei}>
          Guardar
        </button>
      </div>
    </form>
  );
}

function CashierCard({ ctx, role, name, k, rateLabel }) {
  return (
    <div className="card">
      <div className="card-head">
        <strong>{name}</strong>
        <span className={k.active ? 'ok' : 'bad'}>{k.active ? 'activo' : 'inactivo'}</span>
      </div>
      <div className="row">
        <span>Garantía</span>
        <span>{ch.fmtUSD(k.collateral)}</span>
      </div>
      <div className="row">
        <span>Congelada</span>
        <span>{ch.fmtUSD(k.locked)}</span>
      </div>
      <div className="row">
        <span>Tipo ({rateLabel})</span>
        <span>{ch.fmtRate(k.rate)}</span>
      </div>
      <MaxEditor ctx={ctx} role={role} k={k} />
      <div className="row">
        <span>Reputación</span>
        <span>
          ✔ {k.successCount} · ✖ {k.failCount}
        </span>
      </div>
    </div>
  );
}

// ---------- Modo cajero (Polkadot App): the person's own account as a cashier ----------
// Approval -> register (side, rate, max, payment details) -> collateral -> the cashier screens above, signed with
// the person's Product account (c.addr.cajeroUS / cajeroMX are that account inside the Polkadot App).

function CashierHub({ ctx }) {
  const { c, state } = ctx;
  const me = c.addr.cajeroUS;
  const [approved, setApproved] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    ch.isApprovedCashier(c, me)
      .then((ok) => alive && setApproved(ok))
      .catch(() => alive && setApproved(false));
    return () => {
      alive = false;
    };
  }, [c, me, state.us?.registered]);
  const k = state.us; // this account's cashier record (one address, one side)

  if (k?.registered) {
    return (
      <div className="stack">
        <CashierActive ctx={ctx} k={k} />
        {k.kind === 0 ? <CajeroUS ctx={ctx} /> : <CajeroMX ctx={ctx} />}
      </div>
    );
  }
  if (approved === null)
    return (
      <div className="screen">
        <Skeleton rows={3} />
      </div>
    );
  if (!approved) {
    const copy = () =>
      navigator.clipboard
        ?.writeText(me)
        .then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))
        .catch(() => {});
    return (
      <div className="screen">
        <h2>Modo cajero</h2>
        <p className="muted">
          Los cajeros son personas de la comunidad con cuenta de banco. Dejan una garantía en dólar digital dentro del contrato, publican su tipo de cambio y ganan el
          margen. Si fallan, su garantía responde.
        </p>
        <div className="card">
          <strong>1. Pide tu aprobación</strong>
          <small className="muted">
            Antes de atender, el administrador de la red aprueba tu cuenta (hoy el equipo de Iris; en el futuro, Proof of Personhood u OpenGov). Comparte esta dirección:
          </small>
          <button type="button" className="link mono" onClick={copy}>
            {copied ? 'Copiada ✔' : me}
          </button>
        </div>
        <div className="card muted-card">
          <strong>2. Regístrate y deja tu garantía</strong>
          <small className="muted">Cuando te aprueben, aquí eliges si atiendes en EE. UU. o en México, tu tipo de cambio y tu máximo por envío.</small>
        </div>
      </div>
    );
  }
  return <CashierSignup ctx={ctx} />;
}

/// Approved, not registered yet: side, rate, max per transfer and payment details; then the collateral.
function CashierSignup({ ctx }) {
  const { c, state, busy, run } = ctx;
  const [kind, setKind] = useState(1);
  const ref = state.referenceRate ?? 0n;
  const floor = (ref * (10_000n - BigInt(state.maxSpreadBps ?? 150n))) / 10_000n;
  const suggested = kind === 0 ? 995_000n : state.market?.mx?.rate || floor;
  const [rate, setRate] = useState('');
  const [max, setMax] = useState('500');
  const [info, setInfo] = useState('');
  const [step, setStep] = useState(null);
  const rateText = rate || ch.fmtRate(suggested);
  let rateWei = 0n;
  try {
    rateWei = ch.parseUnits(rateText || '0', 6);
  } catch {}
  const maxWei = parseAmount(max);
  const low = kind === 0 ? rateWei < (ch.RATE_SCALE * (10_000n - BigInt(state.maxSpreadBps ?? 150n))) / 10_000n : rateWei < floor;
  const ok = rateWei > 0n && maxWei && info.trim().length >= 3;
  const submit = async (e) => {
    e.preventDefault();
    if (!ok || busy) return;
    await run('Registrándote como cajero', async () => {
      setStep('Registrándote…');
      await ch.send(c, 'cajeroUS', 'remesa', 'registerCashier', [kind, rateWei, maxWei, info.trim()]);
      await ch.setCashierMax(c, 'cajeroUS', maxWei, setStep); // deposits the collateral that covers the max
    });
    setStep(null);
  };
  return (
    <form className="screen" onSubmit={submit}>
      <h2>Regístrate como cajero</h2>
      <p className="ok">✔ Tu cuenta está aprobada.</p>
      <div className="chips" role="tablist" aria-label="Dónde atiendes">
        {[
          [1, 'En México (SPEI)'],
          [0, 'En EE. UU. (Zelle)'],
        ].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => (setKind(k), setRate(''))}>
            {label}
          </button>
        ))}
      </div>
      <label>
        {kind === 0 ? 'Dólar digital que entregas por cada dólar de Zelle' : 'Pesos que pagas por cada dólar digital'}
        <input inputMode="decimal" value={rateText} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} />
      </label>
      {ref > 0n && kind === 1 && (
        <small className={low ? 'bad' : 'muted'}>
          Referencia Banxico: {ch.fmtFx(ref)}. El contrato solo te asigna envíos desde {ch.fmtFx(floor)} hacia arriba.
        </small>
      )}
      {kind === 0 && low && <small className="bad">Con ese tipo el contrato no te asignará envíos (mínimo 0.985).</small>}
      <label>
        Máximo por envío (USD)
        <input inputMode="decimal" value={max} onChange={(e) => setMax(ch.cleanAmount(e.target.value))} />
      </label>
      <small className="muted">
        Tu garantía debe cubrir tu máximo: se depositarán {maxWei ? ch.fmtUSD(maxWei) : '—'} en dólar digital de prueba <Simulado />.
      </small>
      <label>
        {kind === 0 ? 'Tu Zelle (correo o teléfono)' : 'Tu banco para recibir SPEI'}
        <input value={info} onChange={(e) => setInfo(e.target.value)} placeholder={kind === 0 ? 'ana@correo.com' : 'Banco · nombre del titular'} />
      </label>
      <small className="muted">Es público: quien te paga lo ve. Firmarás 5 veces en tu teléfono (registro, dólar digital de prueba, permiso, garantía y tu máximo).</small>
      {step && <Loader label={step} />}
      <button type="submit" className="primary big-btn" disabled={!ok || !!busy}>
        Registrarme y dejar mi garantía
      </button>
    </form>
  );
}

/// Registered: on/off switch (an inactive cashier gets no new transfers).
function CashierActive({ ctx, k }) {
  const { c, busy, run } = ctx;
  return (
    <div className="screen cashier-status">
      <div className="card-head">
        <strong>Modo cajero · {k.kind === 0 ? 'EE. UU. (Zelle)' : 'México (SPEI)'}</strong>
        <span className={k.active ? 'ok' : 'bad'}>{k.active ? '● atendiendo' : '● en pausa'}</span>
      </div>
      <small className="muted">{k.active ? 'El contrato te puede asignar envíos nuevos.' : 'No recibirás envíos nuevos hasta que vuelvas a activarte.'}</small>
      <button type="button" disabled={!!busy} onClick={() => run(k.active ? 'Pausando' : 'Activando', () => ch.send(c, 'cajeroUS', 'remesa', 'setActive', [!k.active]))}>
        {k.active ? 'Pausar' : 'Volver a atender'}
      </button>
    </div>
  );
}

// ---------- Recibido (recipient) ----------

// ---------- movements (dashboard) and tickets ----------

const ACTIVE = ['Reserved', 'Assigned', 'Paid'];
const DONE = ['Confirmed'];
const fmtDate = (s) => (s ? new Date(Number(s) * 1000).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/// Names for addresses in tickets and lists: "@maria_mx" when they have a profile. Cached per address.
function useNames(c, addresses) {
  const [names, setNames] = useState({});
  const key = [...new Set(addresses.filter(Boolean))].sort().join();
  useEffect(() => {
    let alive = true;
    const missing = key.split(',').filter((a) => a && a !== ZERO && !(a in names));
    if (!missing.length) return;
    Promise.all(missing.map((a) => ch.getProfile(c, a).then((p) => [a, p]).catch(() => [a, null]))).then((rows) => {
      if (alive) setNames((n) => ({ ...n, ...Object.fromEntries(rows) }));
    });
    return () => {
      alive = false;
    };
  }, [c, key]);
  return (a) => (!a || a === ZERO ? '—' : ch.displayName(names[a], a));
}

/// How a transfer looks from one account: direction, who is on the other side, and the amount that matters to them.
function perspective(t, me) {
  const inv = isInv(t);
  if (t.sender === me) return { dir: 'out', icon: '↑', other: t.recipient, verb: 'Enviaste a', label: inv ? 'Envío a EE. UU.' : 'Envío', amount: `−${paidText(t)}` };
  if (t.recipient === me) return { dir: 'in', icon: '↓', other: t.sender, verb: 'Recibiste de', label: inv ? 'Desde México' : 'Recibido', amount: gotText(t) === '—' ? '—' : `+${gotText(t)}` };
  return { dir: 'cashier', icon: '⇄', other: t.sender, verb: 'Atendiste envío de', label: 'Atendido', amount: paidText(t) };
}

function MoveItem({ t, me, name, href }) {
  const p = perspective(t, me);
  return (
    <li>
      <a href={href} className="move">
        <span className={`move-icon ${p.dir}`} aria-hidden="true">
          {p.icon}
        </span>
        <span className="move-main">
          <span className="move-title">{name(p.other)}</span>
          <small className="muted">
            {p.label} #{String(t.id)} · {fmtDate(t.createdAt)}
          </small>
        </span>
        <span className="move-side">
          <Money text={p.amount} className={`move-amount${p.dir === 'in' ? ' ok' : ''}`} />
          <span className={`st ${t.statusName}`}>{statusEs(t)}</span>
        </span>
      </a>
    </li>
  );
}

function Movimientos({ ctx, roles, ticketId, path }) {
  const { c, state } = ctx;
  const [role, setRole] = useState(() => firstRole(roles));
  const [filter, setFilter] = useState('all');
  const me = c.addr[role];
  // Refetch when any transfer changes state (the shared poll updates `state` every 2 s).
  const changes = `${state.nextId}:${state.transfers.map((t) => t.status).join('')}`;
  const list = useMovements(c, me, undefined, changes);
  const name = useNames(c, (list ?? []).flatMap((t) => [t.sender, t.recipient]));

  if (ticketId) return <Ticket ctx={ctx} id={BigInt(ticketId.replace(/^i/, ''))} inverse={ticketId.startsWith('i')} me={me} />;

  const picker = roles.length > 1 && (
    <div className="chips scroll" role="tablist" aria-label="Cuenta">
      {byAccountOrder(roles).map((r) => (
        <button key={r} role="tab" aria-selected={r === role} className={r === role ? 'on' : ''} onClick={() => (pickRole(r), setRole(r))}>
          {ACCOUNT_ES[r]}
        </button>
      ))}
    </div>
  );

  const rows = list ?? [];
  const fwd = rows.filter((t) => !isInv(t));
  const inv = rows.filter(isInv);
  const sentUSD = fwd.filter((t) => t.sender === me && t.statusName !== 'Expired').reduce((s, t) => s + t.amountUSD, 0n);
  const gotMXN = fwd.filter((t) => t.recipient === me && ['Paid', 'Confirmed'].includes(t.statusName)).reduce((s, t) => s + t.amountMXN, 0n);
  const invSentMXN = inv.filter((t) => t.sender === me && t.statusName !== 'Expired').reduce((s, t) => s + t.amountMXN, 0n);
  const invGotUSD = inv.filter((t) => t.recipient === me && ['Paid', 'Confirmed'].includes(t.statusName)).reduce((s, t) => s + t.amountUSD, 0n);
  const active = rows.filter((t) => ACTIVE.includes(t.statusName)).length;
  const done = rows.filter((t) => DONE.includes(t.statusName)).length;
  const shown = rows.filter((t) =>
    filter === 'active' ? ACTIVE.includes(t.statusName) : filter === 'done' ? DONE.includes(t.statusName) : filter === 'other' ? !ACTIVE.includes(t.statusName) && !DONE.includes(t.statusName) : true,
  );

  return (
    <div className="stack">
      {picker}
      <div className="screen">
        <h2>Movimientos</h2>
        <div className="stats">
          <div className="stat">
            <small>Enviado</small>
            <strong>{ch.fmtUSD(sentUSD)}</strong>
          </div>
          <div className="stat">
            <small>Recibido</small>
            <strong>{ch.fmtMXN(gotMXN)}</strong>
          </div>
          <div className="stat">
            <small>En curso</small>
            <strong>{active}</strong>
          </div>
          <div className="stat">
            <small>Completados</small>
            <strong>{done}</strong>
          </div>
        </div>
        {rows.length > 0 && <MonthlySummary rows={rows} me={me} state={state} />}
        {inv.length > 0 && (
          <small className="muted inv-totals">
            México → EE. UU.: {[invSentMXN > 0n && `enviaste ${ch.fmtMXN(invSentMXN)}`, invGotUSD > 0n && `recibiste ${ch.fmtUSD(invGotUSD)}`].filter(Boolean).join(' · ') || 'sin movimientos completados'}
          </small>
        )}
        <div className="chips scroll">
          {[
            ['all', 'Todos'],
            ['active', 'En curso'],
            ['done', 'Completados'],
            ['other', 'Otros'],
          ].map(([k, l]) => (
            <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
        {list === null && <Skeleton rows={4} />}
        {list && shown.length === 0 && (rows.length ? <Empty icon="list" title="Nada en este filtro" hint="Prueba con «Todos»." /> : <Empty icon="inbox" title="Aún no tienes movimientos" hint="Aquí verás cada envío con su comprobante." />)}
        <ul className="moves">
          {shown.map((t) => (
            <MoveItem key={ch.moveKey(t)} t={t} me={me} name={name} href={`#${path}/${ch.moveKey(t)}`} />
          ))}
        </ul>
        <small className="muted">Este historial se lee directo del contrato: nadie puede borrarlo ni cambiarlo.</small>
      </div>
    </div>
  );
}

/// "Resumen mensual": one bar per month (the last 6) for what the account sent, or what it received if it only
/// receives. Tap a bar to see that month; "Ver tabla" lists every month. Single series: no legend, the title names it.
function MonthlySummary({ rows, me, state }) {
  const months = monthlySummary(rows, me, { referenceRate: state.referenceRate, maxSpreadBps: state.maxSpreadBps });
  const sends = months.some((m) => m.sentUSD > 0n);
  const value = (m) => (sends ? m.sentUSD : m.gotMXN);
  const fmt = (v) => (sends ? ch.fmtUSD(v) : ch.fmtMXN(v));
  const [pick, setPick] = useState(months.length - 1);
  const [table, setTable] = useState(false);
  const max = months.reduce((a, m) => (value(m) > a ? value(m) : a), 0n);
  const m = months[pick];
  const pct = (v) => (max > 0n ? Math.max(v > 0n ? 4 : 0, Number((v * 1000n) / max) / 10) : 0);
  return (
    <div className="card monthly">
      <div className="card-head">
        <strong>Resumen mensual</strong>
        <button type="button" className="link small" onClick={() => setTable(!table)}>
          {table ? 'Ver gráfica' : 'Ver tabla'}
        </button>
      </div>
      <small className="muted">{sends ? 'Enviado por mes (USD)' : 'Recibido por mes (MXN)'}</small>
      {!table && (
        <div className="bars" role="list">
          {months.map((x, i) => (
            <button
              key={x.key}
              type="button"
              role="listitem"
              className={`bar-col${i === pick ? ' on' : ''}`}
              onClick={() => setPick(i)}
              aria-label={`${x.label} ${x.year}: ${fmt(value(x))}`}
              title={`${x.label} ${x.year}: ${fmt(value(x))}`}
            >
              <span className="bar-track">
                <span className="mbar" style={{ height: `${pct(value(x))}%` }} />
              </span>
              <small>{x.label}</small>
            </button>
          ))}
        </div>
      )}
      {!table && m && (
        <div className="month-detail">
          <div className="row">
            <span>
              {m.label} {m.year}
            </span>
            <strong>{fmt(value(m))}</strong>
          </div>
          {sends && m.gotMXN > 0n && <div className="row"><span>Recibido</span><span>{ch.fmtMXN(m.gotMXN)}</span></div>}
          {!sends && m.sentUSD > 0n && <div className="row"><span>Enviado</span><span>{ch.fmtUSD(m.sentUSD)}</span></div>}
          {m.invSentMXN > 0n && <div className="row"><span>Enviado a EE. UU.</span><span>{ch.fmtMXN(m.invSentMXN)}</span></div>}
          {m.invGotUSD > 0n && <div className="row"><span>Recibido desde México</span><span>{ch.fmtUSD(m.invGotUSD)}</span></div>}
          <div className="row"><span>Movimientos</span><span>{m.count}</span></div>
          {m.saving[1] > 0n && (
            <div className="row">
              <span>Ahorro aprox.</span>
              <span className="ok">
                {ch.fmtUSD(m.saving[0]).replace(' USD', '')} – {ch.fmtUSD(m.saving[1])}
              </span>
            </div>
          )}
        </div>
      )}
      {table && (
        <table className="month-table">
          <thead>
            <tr>
              <th>Mes</th>
              <th>Enviado</th>
              <th>Recibido</th>
              <th>Ahorro aprox.</th>
            </tr>
          </thead>
          <tbody>
            {[...months].reverse().map((x) => (
              <tr key={x.key}>
                <td>
                  {x.label} {x.year}
                </td>
                <td>{[x.sentUSD > 0n && ch.fmtUSD(x.sentUSD), x.invSentMXN > 0n && ch.fmtMXN(x.invSentMXN)].filter(Boolean).join(' + ') || '—'}</td>
                <td>{[x.gotMXN > 0n && ch.fmtMXN(x.gotMXN), x.invGotUSD > 0n && ch.fmtUSD(x.invGotUSD)].filter(Boolean).join(' + ') || '—'}</td>
                <td>{x.saving[1] > 0n ? ch.fmtUSD(x.saving[1]) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/// One transfer as a ticket: amounts, people, folio and every step with the transaction that proves it.
function Ticket({ ctx, id, inverse = false, me }) {
  const { c, state } = ctx;
  const [t, setT] = useState(null);
  const [error, setError] = useState(null);
  const [qr, setQr] = useState(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(null); // receipt image shown big when the device cannot save it directly
  // US -> MX transfers change with the shared poll; MX -> US ones are polled here while they are moving.
  const [beat, setBeat] = useState(0);
  const live = inverse ? beat : state.transfers.find((x) => x.id === id)?.status;
  useEffect(() => {
    if (!inverse || ['Confirmed', 'Expired', 'Disputed'].includes(t?.statusName)) return;
    const timer = setInterval(() => setBeat((b) => b + 1), 5000);
    return () => clearInterval(timer);
  }, [inverse, t?.statusName]);
  useEffect(() => {
    let alive = true;
    ch.getTicket(c, id, { inverse })
      .then((x) => alive && setT(x))
      .catch((e) => alive && setError(ch.errorText(e)));
    return () => {
      alive = false;
    };
  }, [c, id, inverse, live]);
  const name = useNames(c, t ? [t.sender, t.recipient, t.cashierUS, t.cashierMX] : []);
  const proof = t?.steps.at(-1)?.txHash;
  useEffect(() => {
    const url = proof && ctx.txUrl(proof);
    if (!url) return setQr(null);
    QRCode.toDataURL(url, { margin: 1, width: 140 }).then(setQr);
  }, [proof]);

  if (error) return <div className="screen"><p className="bad">No se pudo leer el ticket: {error}</p></div>;
  if (!t)
    return (
      <div className="screen">
        <Skeleton rows={5} />
      </div>
    );
  if (t.statusName === 'None') return <div className="screen"><p className="muted">No existe el envío #{String(id)}.</p></div>;

  const p = perspective(t, me);
  const rate = t.amountMXN && t.amountUSD ? (t.amountMXN * ch.RATE_SCALE) / t.amountUSD : 0n;
  const summary = [
    `Ticket Iris #${t.id}`,
    `${name(t.sender)} → ${name(t.recipient)}`,
    `Enviado: ${paidText(t)}`,
    `Recibe: ${gotText(t)}`,
    `Comisión: $0.00`,
    t.folio && `${isInv(t) ? 'Confirmación Zelle' : 'Folio SPEI'}: ${t.folio}`,
    `Estado: ${statusEs(t)}`,
    proof && `Comprobante: ${ctx.txUrl(proof) ?? proof}`,
  ]
    .filter(Boolean)
    .join('\n');
  const share = async () => {
    try {
      if (navigator.share) return await navigator.share({ title: `Ticket Iris #${t.id}`, text: summary });
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };
  const saveReceipt = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const data = receiptOf(t, name, proof && (ctx.txUrl(proof) ?? proof));
      const blob = await receipt.drawReceiptPng(data, `${import.meta.env.BASE_URL}iris-mark.png`);
      const how = await deliverReceipt(blob, `iris-comprobante-${t.id}.png`, ctx.inHost);
      if (how === 'preview') setPreview({ url: URL.createObjectURL(blob), data });
      else if (how === 'downloaded') ctx.notify('Comprobante guardado en tus descargas.');
    } catch (e) {
      console.error('receipt', e);
      ctx.notify('No se pudo crear el comprobante. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };
  const closePreview = () => {
    URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  return (
    <div className="screen ticket">
      <div className="ticket-head">
        <small className="muted">
          Ticket · {isInv(t) ? 'México → EE. UU.' : 'envío'} #{String(t.id)}
        </small>
        <span className={`st ${t.statusName}`}>{statusEs(t)}</span>
      </div>
      <div className="ticket-amount">
        <Money text={gotText(t) === '—' ? paidText(t) : gotText(t)} />
      </div>
      <small className="muted">
        {p.verb} {name(p.other)}
      </small>

      <div className="card">
        <div className="row"><span>Envía</span><strong>{name(t.sender)}</strong></div>
        <div className="row"><span>Recibe</span><strong>{name(t.recipient)}</strong></div>
        <div className="row"><span>Monto enviado</span><span>{paidText(t)}</span></div>
        <div className="row"><span>Dólar digital</span><span>{ch.fmtUSD(t.usdtAmount)}</span></div>
        <div className="row"><span>Tipo de cambio</span><span>{rate ? `1 USD = ${ch.fmtFx(rate)} MXN` : '—'}</span></div>
        <div className="row"><span>Comisión</span><span className="ok">$0.00</span></div>
        <div className="row"><span>{isInv(t) ? 'Cajero EE. UU.' : 'Cajera US'}</span><span>{t.cashierUS === ZERO ? '—' : name(t.cashierUS)}</span></div>
        <div className="row"><span>{isInv(t) ? 'Cajero México' : 'Cajero MX'}</span><span>{t.cashierMX === ZERO ? '—' : name(t.cashierMX)}</span></div>
        {t.folio && <div className="row"><span>{isInv(t) ? 'Confirmación Zelle' : 'Folio SPEI'}</span><span className="mono">{t.folio}</span></div>}
        <div className="row"><span>Creado</span><span>{fmtDate(t.createdAt)}</span></div>
        {t.paidAt > 0n && <div className="row"><span>Pagado</span><span>{fmtDate(t.paidAt)}</span></div>}
      </div>

      <h3>Pasos en la blockchain</h3>
      <ol className="timeline">
        {t.steps.map((s, i) => (
          <li key={i}>
            <strong>{s.label}</strong>
            <small className="muted">
              {fmtDate(s.time)} · bloque {String(s.block)}
            </small>
            <TxLink ctx={ctx} hash={s.txHash} label="Ver transacción" />
          </li>
        ))}
      </ol>

      {qr && <img className="qr" src={qr} alt="Código QR del comprobante en el explorador de bloques" />}
      <div className="actions">
        <button type="button" className="primary with-icon center-content" disabled={saving} onClick={saveReceipt}>
          <Icon name="download" size={18} /> {saving ? 'Preparando…' : 'Descargar comprobante'}
        </button>
        <button type="button" onClick={share}>
          {copied ? 'Copiado' : navigator.share ? 'Compartir' : 'Copiar texto'}
        </button>
      </div>
      {preview && <ReceiptPreview ctx={ctx} src={preview.url} data={preview.data} fileName={`iris-comprobante-${t.id}.png`} onClose={closePreview} />}
    </div>
  );
}

// The receipt page (app/recibo.html, published on GitHub Pages from the gh-pages branch). Inside the Polkadot App a
// download does nothing, so "Descargar" opens this page in the phone's browser, which can download.
// The receipt travels after "#": browsers never send that part to the server, so GitHub only serves the page.
const RECEIPT_PAGE = 'https://sanchezmirelesruben-dot.github.io/iris-remesas/recibo.html';

/// The receipt, big. In the Polkadot App, "Descargar" asks permission to open the phone's browser (the Host shows its
/// own prompt) and opens the receipt page there, which downloads the image. A long press on the image also works on
/// some phones.
function ReceiptPreview({ ctx, src, data, fileName, onClose }) {
  const [opening, setOpening] = useState(false);
  const [note, setNote] = useState(null);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  const download = async () => {
    if (!ctx.inHost) return receipt.downloadBlob(await (await fetch(src)).blob(), fileName);
    setOpening(true);
    setNote(null);
    try {
      const m = await import('./host.js');
      const r = await m.openExternal(`${RECEIPT_PAGE}#r=${receipt.encodeReceipt(data)}`);
      setNote(
        r === 'opened'
          ? 'Se abrió tu navegador con el comprobante: ahí se descarga. Luego vuelve a la Polkadot App.'
          : r === 'denied'
            ? 'Sin ese permiso no podemos abrir tu navegador. Toca «Descargar» otra vez y elige «Permitir».'
            : 'La Polkadot App no pudo abrir tu navegador. Mantén presionada la imagen para guardarla.',
      );
    } finally {
      setOpening(false);
    }
  };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet receipt-sheet" role="dialog" aria-modal="true" aria-labelledby="receipt-title" onClick={(e) => e.stopPropagation()}>
        <span className="sheet-handle" aria-hidden="true" />
        <h2 id="receipt-title">Tu comprobante</h2>
        <p className="muted">
          {ctx.inHost
            ? 'Toca «Descargar»: la Polkadot App te pedirá permiso para abrir tu navegador, y ahí se guarda en tu teléfono.'
            : 'Toca «Descargar» para guardarlo.'}
        </p>
        <img className="receipt-img" src={src} alt="Comprobante de envío de Iris" />
        {note && <p className="notice-soft">{note}</p>}
        <div className="sheet-actions">
          <button type="button" className="primary with-icon center-content" disabled={opening} onClick={download}>
            <Icon name="download" size={18} /> {opening ? 'Abriendo tu navegador…' : 'Descargar'}
          </button>
          <button type="button" onClick={onClose}>
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- monthly transfers ("Envíos programados", src/recurring.js) ----------

function useRecurring(owner) {
  const [list, setList] = useState(() => LS.get(rec.recurringKey(owner)) ?? []);
  useEffect(() => setList(LS.get(rec.recurringKey(owner)) ?? []), [owner]);
  return {
    list,
    save: (next) => {
      setList(next);
      LS.set(rec.recurringKey(owner), next);
    },
  };
}

/// Opens the send form with this monthly transfer filled in.
const startRecurring = (item, link) => {
  pendingRecipient = item.key;
  pendingAmount = item.amount;
  location.hash = link('enviar');
};

/// Home: "Hoy toca enviar…" for each monthly transfer that is due.
function RecurringDue({ owner, link }) {
  const { list } = useRecurring(owner);
  const due = list.filter((x) => rec.isDue(x));
  if (!due.length) return null;
  return due.map((x) => (
    <div key={x.id} className="notice-soft with-icon recurring-due">
      <Icon name="bell" size={18} />
      <span>
        Hoy toca enviar <strong>{ch.fmtUSD(ch.parseUnits(x.amount, 18))}</strong> a <strong>@{x.key}</strong>.
      </span>
      <button type="button" className="small-btn primary" onClick={() => startRecurring(x, link)}>
        Enviar
      </button>
    </div>
  ));
}

function Programados({ ctx, link }) {
  const { c } = ctx;
  const recurring = useRecurring(c.addr.abuelita);
  const [confirmDel, setConfirmDel] = useState(null);
  const setDay = (id, day) => recurring.save(recurring.list.map((x) => (x.id === id ? { ...x, day: Number(day) } : x)));
  return (
    <div className="screen">
      <h2>Envíos programados</h2>
      <p className="muted">
        Cada mes, el día que elijas, te recordamos el envío y lo abrimos ya listo. Nada se envía solo: siempre confirmas y firmas tú. Se guardan solo en este
        teléfono.
      </p>
      {recurring.list.length === 0 && (
        <Empty icon="bell" title="Aún no tienes envíos programados" hint="Al revisar un envío, marca «Repetir cada mes».">
          <a className="cta subtle" href={`#${link('enviar')}`}>
            <span>
              <strong>Hacer un envío</strong>
              <small>Y marcar «Repetir cada mes» antes de confirmar.</small>
            </span>
            <Icon name="chevron" size={18} />
          </a>
        </Empty>
      )}
      <ul className="contact-list recurring-list">
        {recurring.list.map((x) => (
          <li key={x.id}>
            <Avatar profile={{ name: x.key }} size={44} />
            <span className="move-main">
              <strong className="move-title">@{x.key}</strong>
              <small className="muted">
                <strong>{ch.fmtUSD(ch.parseUnits(x.amount, 18))}</strong> · día{' '}
                <select value={x.day} onChange={(e) => setDay(x.id, e.target.value)} aria-label={`Día del mes para @${x.key}`}>
                  {Array.from({ length: rec.MAX_DAY }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>{' '}
                de cada mes · {rec.isDue(x) ? <span className="bad">toca hoy</span> : x.lastDone === rec.monthKey() ? 'este mes ya quedó' : 'pendiente'}
              </small>
            </span>
            {confirmDel === x.id ? (
              <span className="row-actions">
                <button type="button" className="danger small-btn" onClick={() => (recurring.save(recurring.list.filter((y) => y.id !== x.id)), setConfirmDel(null))}>
                  Borrar
                </button>
                <button type="button" className="small-btn" onClick={() => setConfirmDel(null)}>
                  No
                </button>
              </span>
            ) : (
              <span className="row-actions">
                <button type="button" className="primary small-btn" onClick={() => startRecurring(x, link)}>
                  Enviar
                </button>
                <button type="button" className="icon-btn" aria-label={`Borrar el envío programado a @${x.key}`} title="Borrar" onClick={() => setConfirmDel(x.id)}>
                  ✕
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- contacts (saved recipients) ----------
// Privacy: the address book never goes on-chain (it would publish who sends money to whom).
// It lives on this device, per account. Inside the Polkadot App, whether local storage persists is POR VERIFICAR;
// if it does not, contacts last for the session.

const contactsKey = (owner) => `remesa.contacts.${owner}`;

function useContacts(owner) {
  const [list, setList] = useState(() => LS.get(contactsKey(owner)) ?? []);
  useEffect(() => setList(LS.get(contactsKey(owner)) ?? []), [owner]);
  const save = (next) => {
    setList(next);
    LS.set(contactsKey(owner), next);
  };
  return {
    list,
    has: (key) => list.some((x) => x.key === key),
    add: (contact) => save([{ ...contact, addedAt: Date.now() }, ...list.filter((x) => x.key !== contact.key)]),
    remove: (key) => save(list.filter((x) => x.key !== key)),
  };
}

/// Type a @username, the app checks it on-chain and shows who it is before saving.
function NuevoContacto({ ctx, me, book, onDone }) {
  const { c } = ctx;
  const [alias, setAlias] = useState('');
  const [key, setKey] = useState('');
  const [found, setFound] = useState(null); // null: idle/checking · { owner, profile } · { error }
  const clean = ch.normalizeUsername(key.replace(/^@/, ''));

  useEffect(() => {
    setFound(null);
    if (ch.usernameProblem(clean)) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const owner = await ch.resolveUsername(c, clean);
        if (!alive) return;
        if (owner === ZERO) return setFound({ error: `No existe @${clean}. Pídele su usuario exacto.` });
        if (owner === me) return setFound({ error: 'Ese usuario eres tú.' });
        const profile = await ch.getProfile(c, owner);
        if (alive) setFound({ owner, profile });
      } catch {
        if (alive) setFound({ error: 'No se pudo revisar. Intenta de nuevo.' });
      }
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [c, me, clean]);

  const exists = book.has(clean);
  const ok = found?.owner && !exists;
  const submit = (e) => {
    e.preventDefault();
    if (!ok) return;
    book.add({ key: clean, alias: alias.trim() || found.profile?.name || `@${clean}` });
    onDone?.(clean);
  };

  return (
    <form className="card new-contact" onSubmit={submit}>
      <strong>Nuevo contacto</strong>
      <label>
        Su usuario
        <div className="at-input">
          <span>@</span>
          <input autoFocus autoCapitalize="none" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="maria_mx" />
        </div>
        {clean && ch.usernameProblem(clean) && <small className="muted">{ch.usernameProblem(clean)}</small>}
        {clean && !ch.usernameProblem(clean) && !found && <small className="muted">Buscando…</small>}
        {found?.error && <small className="bad">✖ {found.error}</small>}
        {found?.owner && (
          <small className={exists ? 'muted' : 'ok'}>
            {exists ? 'Ya está en tus contactos.' : `✔ ${found.profile?.name ? `${found.profile.name} · ` : ''}@${clean}`}
          </small>
        )}
      </label>
      <label>
        ¿Cómo le dices? <span className="count">opcional</span>
        <input value={alias} maxLength={40} onChange={(e) => setAlias(e.target.value)} placeholder={found?.profile?.name || 'Ej. Mi nieta María'} />
      </label>
      <div className="actions">
        {onDone && (
          <button type="button" onClick={() => onDone(null)}>
            Cancelar
          </button>
        )}
        <button type="submit" className="primary" disabled={!ok}>
          Guardar contacto
        </button>
      </div>
    </form>
  );
}

function Contactos({ ctx, role, link }) {
  const { c } = ctx;
  const me = c.addr[role];
  const book = useContacts(me);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [confirmDel, setConfirmDel] = useState(null);
  const q = query.trim().toLowerCase();
  const shown = book.list.filter((x) => !q || x.alias.toLowerCase().includes(q) || x.key.includes(q.replace(/^@/, '')));
  const sendTo = (key) => {
    pendingRecipient = key;
    location.hash = link('enviar');
  };

  return (
    <div className="stack">
      <div className="screen">
        <div className="section-head">
          <h2>Contactos</h2>
          {!adding && (
            <button type="button" className="primary small-btn" onClick={() => setAdding(true)}>
              + Agregar
            </button>
          )}
        </div>
        <p className="privacy-note"><Icon name="lock" size={16} /> Tus contactos se guardan solo en este dispositivo. No se publican en la blockchain: nadie puede ver a quién le envías dinero.</p>
        {(adding || book.list.length === 0) && <NuevoContacto ctx={ctx} me={me} book={book} onDone={book.list.length ? () => setAdding(false) : undefined} />}
        {book.list.length > 4 && <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre o @usuario" />}
        <ul className="contact-list">
          {shown.map((x) => (
            <li key={x.key}>
              <Avatar profile={{ name: x.alias.replace(/^@/, '') }} size={44} />
              <span className="move-main">
                <strong className="move-title">{x.alias}</strong>
                <small className="muted">@{x.key}</small>
              </span>
              {confirmDel === x.key ? (
                <span className="row-actions">
                  <button type="button" className="danger small-btn" onClick={() => (book.remove(x.key), setConfirmDel(null))}>
                    Eliminar
                  </button>
                  <button type="button" className="small-btn" onClick={() => setConfirmDel(null)}>
                    No
                  </button>
                </span>
              ) : (
                <span className="row-actions">
                  <button type="button" className="primary small-btn" onClick={() => sendTo(x.key)}>
                    Enviar
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Eliminar a ${x.alias}`} title="Eliminar" onClick={() => setConfirmDel(x.key)}>
                    ✕
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {book.list.length > 0 && shown.length === 0 && <p className="muted">Nadie coincide con “{query}”.</p>}
      </div>
    </div>
  );
}

// ---------- trust: downloadable receipt, notifications, help ----------

/// Hands the receipt to the device, by the first way that works:
/// 1. the phone's share sheet with the file ("Guardar en Archivos", Galería, Drive, WhatsApp…), on phones and in the
///    Polkadot App, where a plain download is often ignored;
/// 2. a normal download (computers);
/// 3. 'preview': the caller shows the image; its "Descargar" opens the receipt page in the phone's browser.
/// The Host SDK 0.39 has no "save file" call (checked in @parity/product-sdk-host's types, 2026-12-02).
async function deliverReceipt(blob, fileName, inHost) {
  const file = new File([blob], fileName, { type: 'image/png' });
  const touch = matchMedia('(pointer: coarse)').matches;
  if ((inHost || touch) && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Comprobante Iris' });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled'; // the person closed the sheet
    }
  }
  if (inHost) return 'preview'; // a download from inside the Polkadot App does nothing (seen on Android, 2026-12-02)
  receipt.downloadBlob(blob, fileName);
  return 'downloaded';
}

/// The ticket as plain receipt data (receipt.js draws it, here and on the receipt page).
function receiptOf(t, name, proofUrl) {
  const proofHash = t.steps?.at(-1)?.txHash;
  const rate = t.amountMXN && t.amountUSD ? (t.amountMXN * ch.RATE_SCALE) / t.amountUSD : 0n;
  const when = (s) => (s > 0n ? new Date(Number(s) * 1000).toLocaleString('es-MX') : '—');
  return {
    id: String(t.id),
    headline: `${name(t.recipient)} recibe${isInv(t) ? ' en EE. UU.' : ''}`,
    amount: gotText(t) === '—' ? paidText(t) : gotText(t),
    status: statusEs(t),
    rows: [
      ['Envía', name(t.sender)],
      ['Recibe', name(t.recipient)],
      ['Monto enviado', paidText(t)],
      ['Tipo de cambio', rate ? `1 USD = ${ch.fmtFx(rate)} MXN` : '—'],
      ['Comisión', '$0.00'],
      [isInv(t) ? 'Confirmación Zelle (simulada)' : 'Folio SPEI (simulado)', t.folio || '—'],
      ['Creado', when(t.createdAt ?? 0n)],
      ['Pagado', when(t.paidAt ?? 0n)],
      ['Transacción', proofHash ? `${proofHash.slice(0, 10)}…${proofHash.slice(-8)}` : '—'],
    ],
    qr: proofUrl ? receipt.packQr(QRCode.create(proofUrl, { errorCorrectionLevel: 'M' }).modules) : null,
  };
}

/// Notifications derived from the account's own movements (no server: the blockchain is the source).
function notificationsFor(rows, me, name) {
  const out = [];
  for (const t of rows) {
    const inv = isInv(t);
    const amount = gotText(t) === '—' ? paidText(t) : gotText(t); // what the recipient gets
    if (t.recipient === me) {
      if (['Paid', 'Confirmed'].includes(t.statusName)) out.push({ t, icon: 'receive', title: `Recibiste ${amount}`, body: `De ${name(t.sender)}${inv ? ' (desde México, por Zelle)' : ''}` });
      else if (['Reserved', 'Assigned'].includes(t.statusName)) out.push({ t, icon: 'bell', title: 'Te están enviando dinero', body: `${name(t.sender)} te envió ${paidText(t)}` });
    } else if (t.sender === me) {
      const by = {
        Reserved: ['send', 'Envío creado', inv ? 'Esperando que el cajero confirme tu SPEI' : 'Esperando confirmación de tu Zelle'],
        Assigned: ['bolt', 'Tu dinero va en camino', `Para ${name(t.recipient)}`],
        Paid: ['receive', 'Depositado', `${name(t.recipient)} ya tiene ${amount}`],
        Confirmed: ['shield', 'Entregado', `${name(t.recipient)} confirmó que recibió ${amount}`],
        Expired: ['alert', 'Reserva caducada', 'No se cobró nada'],
        Disputed: ['alert', 'Envío en revisión', `${name(t.recipient)} dice que no le llegó`],
      }[t.statusName];
      if (by) out.push({ t, icon: by[0], title: by[1], body: by[2] });
    }
  }
  return out;
}
// ---------- phone notifications (Polkadot App) ----------
// Which changes are worth a phone notification: money coming or arriving, and anything that went wrong. Not the
// person's own steps (creating a transfer, confirming it).
const PUSH_KEY = 'iris.push.on';
const pushedKey = (me) => `iris.pushed.${me}`;
const pushWorthy = (n, me) =>
  n.t.recipient === me ? ['Assigned', 'Paid'].includes(n.t.statusName) : ['Assigned', 'Paid', 'Expired', 'Disputed'].includes(n.t.statusName);
const REMIND_BEFORE_RELEASE_S = 60 * 60; // the "confirma que te llegó" reminder fires 1 h before the 24 h auto-release

/// Inside the Polkadot App, with notifications on: watches the person's newest transfers and sends a phone
/// notification for each new step. The first look only remembers what is there (no flood of old news).
function PushWatcher({ ctx, me }) {
  const { c, state } = ctx;
  // MX -> US transfers are polled only while notifications are on.
  const inverse = useInverse(c, LS.get(PUSH_KEY) === true ? me : null, state, 0);
  const mine = [...state.transfers, ...(inverse.data?.transfers ?? [])].filter((t) => t.sender === me || t.recipient === me);
  const name = useNames(c, mine.flatMap((t) => [t.sender, t.recipient]));
  const sig = mine.map((t) => `${ch.moveKey(t)}:${t.status}`).join(',');
  useEffect(() => {
    if (LS.get(PUSH_KEY) !== true || !me) return;
    const items = notificationsFor(mine, me, name).filter((n) => pushWorthy(n, me));
    const stored = LS.get(pushedKey(me));
    const done = new Set(stored ?? []);
    const fresh = stored ? items.filter((n) => !done.has(notifSig(n))) : [];
    for (const n of items) done.add(notifSig(n));
    LS.set(pushedKey(me), [...done].slice(-200));
    if (!fresh.length) return;
    import('./host.js').then(async (m) => {
      for (const n of fresh) {
        await m.pushNotification(`Iris · ${tr(n.title)}. ${tr(n.body)}`);
        // Money received: remind to confirm it before the contract releases it on its own.
        if (n.t.recipient === me && n.t.statusName === 'Paid' && n.t.paidAt > 0n) {
          const at = (Number(n.t.paidAt) + Number(ch.AUTO_RELEASE_SECONDS) - REMIND_BEFORE_RELEASE_S) * 1000;
          if (at > Date.now()) await m.pushNotification(tr('Iris · ¿Ya te llegó tu dinero? Confírmalo en Movimientos, o se liberará solo en 1 hora.'), at);
        }
      }
    });
  }, [sig, me]);
  return null;
}

/// With notifications on: one phone notification per monthly transfer and month, scheduled for its day at 9:00.
function RecurringReminders({ me }) {
  const { list, save } = useRecurring(me);
  const sig = list.map((x) => `${x.id}:${x.day}:${x.lastDone}:${x.scheduledFor ?? ''}`).join(',');
  useEffect(() => {
    if (LS.get(PUSH_KEY) !== true || !list.length) return;
    const todo = list.map((x) => [x, rec.nextDue(x)]).filter(([x, at]) => x.scheduledFor !== `${rec.monthKey(at)}:${x.day}`);
    if (!todo.length) return;
    import('./host.js').then(async (m) => {
      const done = new Map();
      for (const [x, at] of todo) {
        const id = await m.pushNotification(`Iris · Hoy toca enviar ${ch.fmtUSD(ch.parseUnits(x.amount, 18))} a @${x.key}. Ábrelo y confírmalo.`, at.getTime());
        if (id !== null) done.set(x.id, `${rec.monthKey(at)}:${x.day}`);
      }
      if (done.size) save(list.map((x) => (done.has(x.id) ? { ...x, scheduledFor: done.get(x.id) } : x)));
    });
  }, [sig, me]);
  return null;
}

/// Avisos: turn phone notifications on or off (Polkadot App only).
function PushToggle({ ctx }) {
  const [on, setOn] = useState(() => LS.get(PUSH_KEY) === true);
  const [note, setNote] = useState(null);
  const [asking, setAsking] = useState(false);
  if (!ctx.inHost) return null;
  const enable = async () => {
    setAsking(true);
    setNote(null);
    try {
      const m = await import('./host.js');
      const ok = await m.askNotifications();
      if (ok) {
        LS.set(PUSH_KEY, true);
        setOn(true);
        await m.pushNotification(tr('Iris · Listo: te avisaremos cuando tu dinero avance o te llegue un envío.'));
      } else
        setNote(ok === false ? 'Sin ese permiso no podemos avisarte. Puedes activarlo cuando quieras.' : 'Tu Polkadot App no permite notificaciones todavía.');
    } finally {
      setAsking(false);
    }
  };
  const disable = () => {
    LS.set(PUSH_KEY, false);
    setOn(false);
  };
  return (
    <div className={`notice-soft with-icon push-toggle${on ? ' on' : ''}`}>
      <Icon name="bell" size={18} />
      <span>{on ? 'Notificaciones activadas en tu teléfono.' : 'Recibe una notificación en tu teléfono cuando llegue o avance tu dinero.'}</span>
      {on ? (
        <button type="button" className="link" onClick={disable}>
          Desactivar
        </button>
      ) : (
        <button type="button" className="small-btn primary" disabled={asking} onClick={enable}>
          {asking ? 'Pidiendo permiso…' : 'Activar'}
        </button>
      )}
      {note && <small className="muted push-note">{note}</small>}
    </div>
  );
}

// "Read" marker per account: the notifications seen last time (id + status).
const seenKey = (me) => `iris.seen.${me}`;

/// Deletes what this device keeps for an account (on "Cerrar sesión" with "borrar mis datos").
function forgetDevice(address) {
  for (const k of [contactsKey(address), myClabeKey(address), seenKey(address), pushedKey(address)]) {
    try {
      localStorage.removeItem(k);
    } catch {}
  }
}
const notifSig = (n) => `${ch.moveKey(n.t)}:${n.t.status}`; // US -> MX keeps its old form ("12:3")

function Avisos({ ctx, role, link }) {
  const { c, state } = ctx;
  const me = c.addr[role];
  const changes = `${state.nextId}:${state.transfers.map((t) => t.status).join('')}`;
  const list = useMovements(c, me, 30, changes);
  const name = useNames(c, (list ?? []).flatMap((t) => [t.sender, t.recipient]));
  const items = list ? notificationsFor(list, me, name) : [];
  const [seen] = useState(() => new Set(LS.get(seenKey(me)) ?? []));
  // Opening the inbox marks everything as read (new ones stay highlighted during this visit).
  useEffect(() => {
    if (list) LS.set(seenKey(me), items.map(notifSig));
  }, [list, me]);

  return (
    <div className="screen">
      <h2>Avisos</h2>
      <PushToggle ctx={ctx} />
      {list === null && <Skeleton rows={4} />}
      {list && items.length === 0 && <Empty icon="bell" title="Sin avisos por ahora" hint="Aquí te avisamos cuando tu dinero avance o te llegue un envío." />}
      <ul className="moves">
        {items.map((n) => (
          <li key={notifSig(n)}>
            <a href={`#${link('movimientos')}/${ch.moveKey(n.t)}`} className={`move${seen.has(notifSig(n)) ? '' : ' unread'}`}>
              <span className={`move-icon ${n.icon === 'receive' ? 'in' : ''}`} aria-hidden="true">
                <Icon name={n.icon} size={18} />
              </span>
              <span className="move-main">
                <span className="move-title">{n.title}</span>
                <small className="muted">
                  {n.body} · {fmtDate(n.t.createdAt)}
                </small>
              </span>
              {!seen.has(notifSig(n)) && <span className="dot-new" aria-label="Nuevo" />}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FAQ = [
  ['¿Cuánto cuesta enviar?', 'Nada: la comisión es 0%. Los cajeros ganan solo un pequeño margen en el tipo de cambio, con un tope público de 1.5% bajo la referencia de Banxico, y siempre lo ves antes de enviar.'],
  ['¿Cuánto tarda en llegar?', 'Normalmente minutos. En cuanto la cajera confirma tu Zelle, un cajero en México deposita por SPEI y tú ves cada paso en el seguimiento.'],
  ['¿Cuánto puedo enviar?', null], // filled with the live max
  ['¿Es seguro?', 'Antes de que pagues, la garantía del cajero queda bloqueada en un contrato con reglas públicas. Si un cajero no cumple, se reasigna tu envío y pierde reputación. Nadie puede mover tu dinero fuera de esas reglas.'],
  ['¿Quién ve mis datos?', 'Tu @usuario, nombre y descripción son públicos. Tu CLABE se guarda cifrada (solo los cajeros aprobados la leen para depositarte) y tus contactos se quedan en tu dispositivo.'],
  ['¿Qué pasa si no me llega?', 'En la pantalla Recibir toca «No me llegó». El envío queda en revisión y los fondos se congelan hasta resolverlo.'],
  ['¿Qué es el tipo de cambio garantizado?', 'Al confirmar tu envío, el tipo de cambio queda apartado 15 minutos mientras pagas por Zelle. Si la cajera no confirma a tiempo, la reserva caduca y no se cobra nada.'],
];

function AyudaPage({ ctx }) {
  const { state } = ctx;
  const maxNow = ch.marketMax(state.market);
  return (
    <div className="screen">
      <h2>Ayuda</h2>
      <p className="muted">Respuestas rápidas sobre cómo funciona Iris.</p>
      <div className="faq">
        {FAQ.map(([q, a]) => (
          <details key={q}>
            <summary>
              {q}
              <Icon name="chevron" size={16} />
            </summary>
            <p>{a ?? `Hasta ${ch.fmtUSD(maxNow)} por envío con los cajeros disponibles ahora. Si necesitas más, divídelo en varios envíos. Cada cajero publica su propio máximo.`}</p>
          </details>
        ))}
      </div>
      <div className="card">
        <strong>Límites de hoy</strong>
        <div className="row">
          <span>Máximo por envío</span>
          <span>{ch.fmtUSD(maxNow)}</span>
        </div>
        <div className="row">
          <span>Reservas abiertas a la vez</span>
          <span>3</span>
        </div>
        <div className="row">
          <span>Tipo garantizado</span>
          <span>15 minutos</span>
        </div>
        <div className="row">
          <span>Comisión</span>
          <span className="ok">$0.00</span>
        </div>
      </div>
      <Ayuda />
    </div>
  );
}

// ---------- sign-up and profile ----------

// Photos already resolved in this session (CID or Host key -> image URL).
const photoCache = new Map();

/// Image URL for a profile photo: this browser's copy (local demo / just uploaded) or, inside the Polkadot App,
/// the bytes read from Bulletin through the Host. There is no public gateway for Bulletin, so in a normal browser a
/// photo uploaded from another device falls back to the initials.
function usePhoto(id) {
  const [src, setSrc] = useState(() => (id ? photoCache.get(id) ?? photo.localGet(id) : null));
  useEffect(() => {
    if (!id) return setSrc(null);
    const known = photoCache.get(id) ?? photo.localGet(id);
    if (known) return setSrc(known);
    setSrc(null);
    if (!photo.isHostKey(id)) return;
    let alive = true;
    import('./host.js')
      .then((m) => m.bulletinLookup(id))
      .then((bytes) => {
        if (!bytes) return;
        const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        photoCache.set(id, url);
        if (alive) setSrc(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id]);
  return src;
}

function Avatar({ profile, size = 56, src: override }) {
  const src = usePhoto(override ? null : profile?.avatarCid) ?? override;
  const style = { width: size, height: size, fontSize: size * 0.38 };
  if (src) return <img className="avatar photo" src={src} style={style} alt="" />;
  return (
    <div className="avatar" style={style} aria-hidden="true">
      {ch.initials(profile)}
    </div>
  );
}

/// Saves the picked photo and returns its id for the profile: inside the Polkadot App it goes to Bulletin through the
/// Host (id = the Host's preimage key); on the local demo it stays in this browser under its real CID (simulated).
async function savePhoto(c, role, picked) {
  if (c.host?.[role]) {
    const m = await import('./host.js');
    const id = await m.bulletinUpload(picked.bytes);
    photo.localPut(id, picked.dataUrl); // show it right away on this device, and keep it to renew it later
    photo.markSaved(id);
    return id;
  }
  const id = await photo.localCid(picked.bytes);
  photo.localPut(id, picked.dataUrl);
  return id;
}

/// Guided sign-up in steps, saved with ONE signature (Remesa.setProfile). Also used to edit the profile.
/// needClabe: the CLABE step is required (to receive money). Otherwise it is offered as optional.
function Registro({ ctx, role, profile, needClabe, hasClabe, onDone, onCancel, onSkip }) {
  const { c, busy, run } = ctx;
  const editing = !!profile?.username;
  // Someone who already has an account and opens "Recibir" only needs to add the CLABE: start on that step.
  const [step, setStep] = useState(editing && needClabe ? 2 : 0);
  const [username, setUsername] = useState(profile?.username ?? '');
  const [name, setName] = useState(profile?.name ?? '');
  const [description, setDescription] = useState(profile?.description ?? '');
  const [avatarCid, setAvatarCid] = useState(profile?.avatarCid ?? '');
  const [picked, setPicked] = useState(null); // { bytes, dataUrl } chosen but not uploaded yet
  const [photoErr, setPhotoErr] = useState(null);
  const fileRef = useRef(null);
  const pickPhoto = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPhotoErr(null);
    try {
      setPicked(await photo.squareJpeg(f));
    } catch {
      setPhotoErr(ERROR_ES.PhotoUnreadable);
    }
  };
  const [clabe, setClabe] = useState('');
  const [kind, setKind] = useState('clabe'); // 'clabe' | 'card': how the person receives (SPEI to a CLABE or debit card)
  const [avail, setAvail] = useState(null); // null: checking | 'free' | 'mine' | 'taken'

  const problem = ch.usernameProblem(username);
  useEffect(() => {
    setAvail(null);
    if (problem) return;
    let alive = true;
    // Wait until the user stops typing, then ask the contract who owns that name.
    const t = setTimeout(() => {
      ch.resolveUsername(c, username)
        .then((owner) => {
          if (!alive) return;
          if (owner === ZERO) setAvail('free');
          else setAvail(owner === c.addr[role] ? 'mine' : 'taken');
        })
        .catch(() => {});
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [c, role, username, problem]);

  // The bank step is always there, so the account can be changed later too. With one already saved it is optional:
  // left empty, setProfile keeps the current one (empty bankRef = no change).
  const showClabe = true;
  const current = hasClabe ? myClabe(ctx, role) : '';
  const steps = ['Usuario', 'Perfil', ...(showClabe ? ['Cuenta bancaria'] : [])];
  const last = step === steps.length - 1;

  // `clabe` holds the receiving account: a CLABE (18 digits) or a debit card (16), both stored encrypted the same way.
  const clean = kind === 'card' ? ch.cleanCard : ch.cleanClabe;
  const show = kind === 'card' ? ch.showCard : ch.showClabe;
  const clabeOk = kind === 'card' ? ch.cardValid(clabe) : ch.clabeValid(clabe);
  const bank = kind === 'clabe' && clabe.length >= 3 ? ch.bankOf(clabe) : null;
  // Checked while typing: the bank as soon as there are 3 digits, the check digit at 18.
  const clabeIssue = !clabe ? null : kind === 'card' ? ch.cardProblem(clabe) : ch.clabeProblem(clabe);
  let clabeMsg = null;
  if (kind === 'card') {
    if (clabeIssue === 'short') clabeMsg = <small className="muted">Faltan {16 - clabe.length} dígitos</small>;
    else if (clabeIssue === 'check') clabeMsg = <small className="bad">✖ Este número de tarjeta no es válido. Revisa los dígitos.</small>;
    else if (clabeOk) clabeMsg = <small className="ok">✔ Número de tarjeta válido</small>;
  } else if (clabeIssue === 'bank')
    clabeMsg = <small className="bad">✖ Ningún banco usa el código {clabe.slice(0, 3)}. Revisa los primeros 3 dígitos.</small>;
  else if (clabeIssue === 'short')
    clabeMsg = <small className="muted">{bank ? `${bank} · ` : ''}Faltan {18 - clabe.length} dígitos</small>;
  else if (clabeIssue === 'check')
    clabeMsg = <small className="bad">✖ El último dígito no coincide{bank ? ` (${bank})` : ''}. Revisa que no falte, sobre o se cambie un número.</small>;
  else if (clabeOk) clabeMsg = <small className="ok">✔ CLABE válida · {bank}</small>;

  // Why "Siguiente" is disabled, in plain words, instead of a silent grey button.
  let blocker = null;
  if (step === 0) {
    if (!username) blocker = 'Escribe un nombre de usuario.';
    else if (problem) blocker = problem + '.';
    else if (avail === null) blocker = 'Revisando si está disponible…';
    else if (avail === 'taken') blocker = 'Ese usuario ya lo tiene alguien más.';
  }
  if (showClabe && step === 2) {
    const what = kind === 'card' ? 'tarjeta' : 'CLABE';
    if (needClabe && !clabeOk) blocker = kind === 'card' ? 'Escribe una tarjeta de débito válida de 16 dígitos.' : 'Escribe una CLABE válida de 18 dígitos.';
    else if (clabe && !clabeOk) blocker = `Corrige la ${what} o déjala vacía.`;
  }

  const save = async () => {
    const tx = await run(editing ? 'Guardando tu perfil' : 'Creando tu cuenta', () =>
      (async () => {
        const ref = clabeOk ? await ch.sealClabe(clabe, await ch.bankKey(c)) : '';
        // A photo that cannot be uploaded right now must not block the rest: the profile is saved with the photo it
        // already had, and the person is told to try the photo again later.
        let photoId = avatarCid.trim();
        let photoFailed = false;
        if (picked) {
          try {
            photoId = await savePhoto(c, role, picked);
          } catch (e) {
            if (ch.errorText(e) === 'SignRejected') throw e;
            photoFailed = true;
            photoId = profile?.avatarCid ?? '';
          }
        }
        const hash = await ch.send(c, role, 'remesa', 'setProfile', [username, name.trim(), description.trim(), photoId, ref]);
        if (clabeOk) LS.set(myClabeKey(c.addr[role]), clabe);
        if (photoFailed) ctx.notify('Guardamos tus datos, pero la foto no se pudo subir ahora. Cámbiala más tarde desde tu perfil.');
        return hash;
      })(),
    );
    if (tx) onDone?.();
  };
  const next = (e) => {
    e.preventDefault();
    if (blocker || busy) return;
    if (last) save();
    else setStep(step + 1);
  };

  return (
    <form className="screen" onSubmit={next}>
      <div className="steps" aria-label={`Paso ${step + 1} de ${steps.length}`}>
        {steps.map((s, i) => (
          <div key={s} className={`step${i < step ? ' done' : ''}${i === step ? ' now' : ''}`}>
            <span className="bar-fill" />
            <small>{s}</small>
          </div>
        ))}
      </div>

      {step === 0 && (
        <>
          <h2>{editing ? 'Tu nombre de usuario' : 'Crea tu cuenta'}</h2>
          <p className="muted">
            {editing ? 'Puedes cambiarlo; el anterior quedará libre.' : 'Así te encontrarán para enviarte dinero. No necesitas saber nada de cripto.'}
          </p>
          <label>
            Nombre de usuario
            <div className="at-input">
              <span>@</span>
              <input
                autoFocus
                autoCapitalize="none"
                autoComplete="username"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(ch.normalizeUsername(e.target.value))}
                placeholder="maria_lopez"
              />
            </div>
            {username && !problem && avail === 'free' && <small className="ok">✔ @{username} está disponible</small>}
            {username && !problem && avail === 'mine' && <small className="ok">✔ Es tu usuario actual</small>}
            {username && !problem && avail === 'taken' && <small className="bad">✖ @{username} ya está ocupado</small>}
            {(!username || problem) && <small className="muted">3 a 32 caracteres: letras, números y _ . Empieza con una letra.</small>}
          </label>
        </>
      )}

      {step === 1 && (
        <>
          <h2>Tu perfil</h2>
          <p className="muted">Opcional. Ayuda a que quien te envía dinero sepa que eres tú.</p>
          <p className="privacy-note"><Icon name="eye" size={16} /> Tu @usuario, nombre y descripción son <strong>públicos</strong> en la blockchain. Usa solo lo que quieras compartir.</p>
          <div className="photo-picker">
            <button type="button" className="photo-btn" onClick={() => fileRef.current?.click()} aria-label="Elegir foto de perfil">
              <Avatar profile={{ name, username, avatarCid }} size={88} src={picked?.dataUrl} />
              <span className="photo-badge" aria-hidden="true">
                <Icon name="user" size={14} />
              </span>
            </button>
            <div className="photo-side">
              <strong>{name.trim() || `@${username}`}</strong>
              <div className="muted">@{username}</div>
              <span className="photo-actions">
                <button type="button" className="small-btn" onClick={() => fileRef.current?.click()}>
                  {picked || avatarCid ? 'Cambiar foto' : 'Elegir foto'}
                </button>
                {(picked || avatarCid) && (
                  <button type="button" className="link small" onClick={() => (setPicked(null), setAvatarCid(''))}>
                    Quitar
                  </button>
                )}
              </span>
            </div>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} />
          </div>
          {photoErr && <small className="bad">{photoErr}</small>}
          {picked && (
            <small className="muted">
              ✓ Foto lista. {c.host?.[role] ? 'Se guardará al terminar.' : <>Se guardará al terminar <Simulado /></>}
            </small>
          )}
          <label>
            Nombre
            <input autoFocus value={name} maxLength={64} onChange={(e) => setName(e.target.value)} placeholder="María López" autoComplete="name" />
          </label>
          <label>
            Descripción <span className="count">{description.length}/280</span>
            <textarea className="desc" rows={3} maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ej. Recibo el apoyo de mi familia en Texas" />
          </label>
          <p className="privacy-note">
            <Icon name="eye" size={16} /> Tu foto es <strong>pública</strong>: cualquiera que vea tu perfil puede verla. Se guarda por unas 2 semanas; Iris te avisará en tu perfil para renovarla.
          </p>
          {!c.host?.[role] && (
          <details className="help">
            <summary>Opciones avanzadas · pegar un CID</summary>
            <label>
              CID de una foto que ya está en Bulletin
              <input className="mono" value={avatarCid} maxLength={128} onChange={(e) => (setPicked(null), setAvatarCid(e.target.value.trim()))} placeholder="bafk… o 0x…" />
            </label>
          </details>
          )}
        </>
      )}

      {showClabe && step === 2 && (
        <>
          <h2>¿Dónde recibes tu dinero?</h2>
          <p className="muted">
            {hasClabe ? (
              <>
                Ya recibes en <strong>{current ? maskClabe(current) : 'tu cuenta registrada (cifrada)'}</strong>. Escribe otra solo si quieres cambiarla; si lo
                dejas vacío, se conserva.
              </>
            ) : needClabe ? (
              'Tu CLABE o tu tarjeta de débito. Las encuentras en la app de tu banco.'
            ) : (
              'Opcional: solo si también quieres recibir dinero. Puedes agregarla después.'
            )}
          </p>
          <div className="chips" role="tablist" aria-label="Tipo de cuenta">
            {[
              ['clabe', 'CLABE (18 dígitos)'],
              ['card', 'Tarjeta de débito'],
            ].map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => (setKind(k), setClabe(''))}>
                {label}
              </button>
            ))}
          </div>
          <label>
            {kind === 'card' ? 'Número de tarjeta de débito' : 'CLABE'} <Simulado />
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="off"
              className="mono"
              value={show(clabe)}
              onChange={(e) => {
                const digits = clean(e.target.value);
                // Backspace over one of the grouping spaces removes no digit: take the digit before it instead.
                const erasedSpace = digits === clabe && e.target.value.length < show(clabe).length;
                setClabe(erasedSpace ? clabe.slice(0, -1) : digits);
              }}
              onPaste={(e) => {
                // Pasted as the bank shows it ("012-180-…", with spaces or a label): keep only the digits.
                e.preventDefault();
                setClabe(clean(e.clipboardData.getData('text')));
              }}
              placeholder={kind === 'card' ? '4152 3134 1234 5678' : '012 180 00123456789 9'}
              aria-label={kind === 'card' ? 'Tarjeta de débito de 16 dígitos' : 'CLABE de 18 dígitos'}
            />
            {clabeMsg}
          </label>
          {kind === 'card' && <small className="muted">Solo tarjetas de débito: a una tarjeta de crédito no se le puede depositar por SPEI.</small>}
          <p className="privacy-note"><Icon name="lock" size={16} /> Tu {kind === 'card' ? 'tarjeta' : 'CLABE'} se guarda <strong>cifrada</strong>: nadie puede verla en la blockchain. Solo los cajeros aprobados la leen para depositarte. Quien te envía dinero solo necesita tu @usuario.</p>
        </>
      )}

      {blocker && <small className="muted">{blocker}</small>}
      <div className="actions">
        {step > 0 ? (
          <button type="button" onClick={() => setStep(step - 1)}>
            Atrás
          </button>
        ) : (
          onCancel && (
            <button type="button" onClick={onCancel}>
              Cancelar
            </button>
          )
        )}
        <button type="submit" className="primary" disabled={!!busy || !!blocker}>
          {last ? (editing ? 'Guardar cambios' : 'Crear mi cuenta') : step === 1 && !name && !description && !picked && !avatarCid ? 'Omitir' : 'Siguiente'}
        </button>
      </div>
      {last && <small className="muted center">Se guarda en la blockchain con una sola firma.</small>}
      {onSkip && step === 0 && (
        <button type="button" className="link" onClick={onSkip}>
          Ahora no
        </button>
      )}
    </form>
  );
}

/// The connected account: profile, the wallet behind the username, and edit.
function Perfil({ ctx, roles }) {
  const { c, state } = ctx;
  const [role, setRole] = useState(() => firstRole(roles));
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showClabe, setShowClabe] = useState(false);
  const [askLogout, setAskLogout] = useState(false);
  const p = state.profiles[role];
  const address = c.addr[role];
  const clabe = myClabe(ctx, role);
  // In the Polkadot App both roles are the same account, so the on-chain answer applies to either.
  const hasBank = role === 'nieta' || c.addr[role] === c.addr.nieta ? state.hasBank : !!clabe;

  const picker = roles.length > 1 && (
    <div className="chips scroll" role="tablist" aria-label="Cuenta">
      {byAccountOrder(roles).map((r) => (
        <button key={r} role="tab" aria-selected={r === role} className={r === role ? 'on' : ''} onClick={() => (pickRole(r), setRole(r), setEditing(false))}>
          {ACCOUNT_ES[r]}
        </button>
      ))}
    </div>
  );

  if (!p.username || editing)
    return (
      <div className="stack">
        {picker}
        <Registro key={role} ctx={ctx} role={role} profile={p} hasClabe={hasBank} onDone={() => setEditing(false)} onCancel={p.username ? () => setEditing(false) : undefined} />
        <Apariencia />
      </div>
    );

  const copy = () => {
    navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="stack">
      {picker}
      <div className="screen">
        <div className="profile-preview big">
          <Avatar profile={p} size={72} />
          <div>
            <h2>{p.name || `@${p.username}`}</h2>
            <div className="muted">@{p.username}</div>
          </div>
        </div>
        {p.description && <p>{p.description}</p>}
        <PhotoRenewal ctx={ctx} role={role} profile={p} />
        <div className="card">
          <div className="card-head">
            <strong>{ctx.inHost ? 'Sesión iniciada con tu Polkadot App' : 'Cuenta de demo'}</strong>
            <span className="ok">● activa</span>
          </div>
          <div className="row">
            <span>Usuario</span>
            <strong>@{p.username}</strong>
          </div>
          <div className="row">
            <span>Dirección</span>
            <button type="button" className="link mono" onClick={copy} title={address}>
              {copied ? 'Copiada ✔' : short(address)}
            </button>
          </div>
          {clabe && (
            <div className="row">
              <span>Recibes en</span>
              <button type="button" className="link mono" onClick={() => setShowClabe(!showClabe)} aria-label={showClabe ? 'Ocultar cuenta' : 'Mostrar cuenta'}>
                {showClabe ? `${ch.showAccount(clabe)}${ch.accountBank(clabe) ? ` · ${ch.accountBank(clabe)}` : ''}` : maskClabe(clabe)} <Icon name="eye" size={14} />
              </button>
            </div>
          )}
          <small className="muted">Para enviarte dinero, basta con que escriban @{p.username}.</small>
        </div>
        <div className="card trust-list">
          <strong>Así cuidamos tus datos</strong>
          <ul>
            <li>Tus llaves viven en tu Polkadot App; Iris nunca las ve ni las guarda.</li>
            <li>Tu CLABE o tarjeta se guarda cifrada: solo los cajeros aprobados pueden leerla para pagarte.</li>
            <li>Cada movimiento de dinero lo apruebas tú en tu teléfono.</li>
          </ul>
        </div>
        <Seguridad ctx={ctx} owner={address} label={`@${p.username}`} />
        {ctx.inHost && (
          <a className="cta subtle" href={`#${location.hash.slice(1).split('/')[0]}/cajero`}>
            <span>
              <strong>Modo cajero</strong>
              <small>Atiende envíos de tu comunidad y gana el margen del tipo de cambio.</small>
            </span>
            <Icon name="chevron" size={18} />
          </a>
        )}
        <button onClick={() => setEditing(true)}>Editar perfil</button>
        <button type="button" className="danger" onClick={() => setAskLogout(true)}>
          Cerrar sesión
        </button>
      </div>
      <Apariencia />
      {askLogout && <LogoutDialog onLogout={(wipe) => ctx.logout({ wipe, address })} onStay={() => setAskLogout(false)} />}
    </div>
  );
}

/// Inside the Polkadot App: reminds the owner to save their photo again before Bulletin drops it (~14 days), using the
/// copy this device kept. Saving the same bytes normally gives the same key, so the profile needs no new signature;
/// if the key changes, the profile is updated with one signature. POR VERIFICAR on a phone.
function PhotoRenewal({ ctx, role, profile }) {
  const { c, busy, run } = ctx;
  const id = profile.avatarCid;
  const copy = id ? photo.localGet(id) : null;
  const left = id ? photo.daysLeft(id) : null;
  if (!c.host?.[role] || !copy || left === null || left > photo.WARN_DAYS) return null;

  const renew = () =>
    run('Renovando tu foto', async () => {
      const m = await import('./host.js');
      const newId = await m.bulletinUpload(photo.dataUrlBytes(copy));
      photo.localPut(newId, copy);
      photo.markSaved(newId);
      if (newId !== id) await ch.send(c, role, 'remesa', 'setProfile', [profile.username, profile.name, profile.description, newId, '']);
    });

  return (
    <div className="notice-soft with-icon">
      <Icon name="bell" size={18} />
      <span>
        {left > 0 ? `Tu foto de perfil se guarda ${left === 1 ? '1 día más' : `${left} días más`}.` : 'Tu foto de perfil ya caducó.'} Renuévala para que
        sigan viéndola.
      </span>
      <button type="button" className="small-btn" disabled={!!busy} onClick={renew}>
        Renovar
      </button>
    </div>
  );
}

/// "¿Cerrar sesión?" bottom sheet. Optionally deletes what this device keeps for the account.
function LogoutDialog({ onLogout, onStay }) {
  const [wipe, setWipe] = useState(false);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onStay();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onStay]);
  return (
    <div className="sheet-backdrop" onClick={onStay}>
      <div className="sheet" role="alertdialog" aria-modal="true" aria-labelledby="logout-title" onClick={(e) => e.stopPropagation()}>
        <span className="sheet-handle" aria-hidden="true" />
        <span className="sheet-icon">
          <Icon name="shield" size={28} />
        </span>
        <h2 id="logout-title">¿Cerrar sesión?</h2>
        <p className="muted">Tu cuenta, tu dinero y tus movimientos quedan guardados en la blockchain. Para volver, solo inicia sesión otra vez.</p>
        <label className="check-row">
          <input type="checkbox" checked={wipe} onChange={(e) => setWipe(e.target.checked)} />
          <span>
            Borrar también mis datos de este dispositivo
            <small className="muted">Tus contactos, la copia de tu CLABE y los avisos vistos. Úsalo si el teléfono no es tuyo.</small>
          </span>
        </label>
        <div className="sheet-actions">
          <button type="button" className="danger-solid" onClick={() => onLogout(wipe)}>
            Cerrar sesión
          </button>
          <button type="button" autoFocus onClick={onStay}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

/// Perfil → Seguridad: "Confirmar envíos con huella o rostro" (src/biometric.js).
function Seguridad({ ctx, owner, label }) {
  const [on, setOn] = useState(() => bio.biometricEnabled(owner));
  const [can, setCan] = useState(null); // null: checking
  const [msg, setMsg] = useState(null);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    bio.biometricAvailable().then(setCan);
    setOn(bio.biometricEnabled(owner));
  }, [owner]);
  const toggle = async () => {
    setMsg(null);
    if (on) {
      bio.disableBiometric(owner);
      setOn(false);
      return;
    }
    setWorking(true);
    try {
      // Inside the Polkadot App, ask the Host's own permission first (a "no" there stops here).
      if (ctx.inHost) {
        const m = await import('./host.js');
        if ((await m.askDevicePermission('Biometrics')) === false) throw new Error('BioCancelled');
      }
      await bio.enableBiometric(owner, label);
      setOn(true);
      setMsg('Listo: antes de cada envío te pediremos tu huella o tu rostro.');
    } catch (e) {
      setMsg(ERROR_ES[ch.errorText(e)] ?? ERROR_ES.BioUnavailable);
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className="card security">
      <strong>Seguridad</strong>
      <label className={`check-row repeat-row${can === false ? ' off' : ''}`}>
        <input type="checkbox" checked={on} disabled={working || (can === false && !on)} onChange={toggle} />
        <span>
          <strong>Confirmar envíos con huella o rostro</strong>
          <small className="muted">
            {can === false && !on
              ? 'Este teléfono no permite usarlos aquí. Cada envío se sigue aprobando en tu Polkadot App.'
              : 'Antes de mandar dinero, tu teléfono te pide tu huella o tu rostro. Se queda solo en este teléfono.'}
          </small>
        </span>
      </label>
      {msg && <small className={on ? 'ok' : 'bad'}>{msg}</small>}
    </div>
  );
}

function Apariencia() {
  return (
    <div className="screen">
      <strong>Apariencia</strong>
      <ThemePicker />
      <small className="muted">Automático usa el mismo tema que tu teléfono o computadora.</small>
      <strong>Idioma</strong>
      <LanguagePicker />
    </div>
  );
}

function Recibido({ ctx }) {
  const { c, state, busy, run } = ctx;
  const latest = state.transfers.find((t) => t.recipient === c.addr.nieta && ['Paid', 'Confirmed', 'Disputed'].includes(t.statusName));
  const incoming = state.transfers.find((t) => t.recipient === c.addr.nieta && t.statusName === 'Assigned');
  const [paidTx, setPaidTx] = useState(null);
  const [qr, setQr] = useState(null);
  useEffect(() => {
    setPaidTx(null);
    if (!latest) return;
    ch.findEventTx(c, 'Paid', latest.id).then(setPaidTx).catch(() => {});
  }, [c, latest?.id]);

  useEffect(() => {
    if (!paidTx) return setQr(null);
    QRCode.toDataURL(ctx.txUrl(paidTx) ?? paidTx, { margin: 1, width: 140 }).then(setQr);
  }, [paidTx]);

  // After all hooks: React needs the same hook count on every render, before and after registering.
  if (!state.hasBank) return <Registro ctx={ctx} role="nieta" profile={state.profiles.nieta} needClabe />;

  return (
    <div className="screen">
      <div className="bank mx">
        <div className="bank-head">
          Mi banco <Simulado />
        </div>
        <div className="muted">Saldo disponible</div>
        <div className="amount">{ch.fmtMXN(state.mxnBalance)}</div>
        <div className="mono muted">{myClabe(ctx, 'nieta') ? maskClabe(myClabe(ctx, 'nieta')) : 'Cuenta registrada · cifrada'}</div>
      </div>

      <CobrarCard ctx={ctx} username={state.profiles.nieta.username} />

      {incoming && <div className="notice wait"><Loader /> Tu dinero viene en camino (envío #{String(incoming.id)})…</div>}

      {latest && (
        <>
          {latest.statusName === 'Paid' && (
            <div className="notice with-icon">
              <Icon name="bell" size={18} /> Recibiste {ch.fmtMXN(latest.amountMXN)}
            </div>
          )}
          <div className="receipt">
            <h3>Recibo · envío #{String(latest.id)}</h3>
            <div className="row">
              <span>Monto</span>
              <strong>{ch.fmtMXN(latest.amountMXN)}</strong>
            </div>
            <div className="row">
              <span>Enviado</span>
              <span>{ch.fmtUSD(latest.amountUSD)}</span>
            </div>
            <div className="row">
              <span>Folio SPEI</span>
              <span className="mono">{latest.folio}</span>
            </div>
            <div className="row">
              <span>Fecha</span>
              <span>{new Date(Number(latest.paidAt) * 1000).toLocaleString('es-MX')}</span>
            </div>
            <div className="row">
              <span>Estado</span>
              <span className={`st ${latest.statusName}`}>{STATUS_ES[latest.statusName]}</span>
            </div>
            {ch.autoReleaseAt(latest) && (
              <small className="muted">
                Si no respondes, el envío se da por recibido solo el{' '}
                {new Date(Number(ch.autoReleaseAt(latest)) * 1000).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}. Si no te llegó,
                avisa antes con "No me llegó".
              </small>
            )}
            {qr && <img className="qr" src={qr} alt="Código QR del recibo en el explorador de bloques" />}
            <TxLink ctx={ctx} hash={paidTx} label="Comprobante en la blockchain" />
          </div>
          {latest.statusName === 'Paid' && (
            <div className="actions">
              <button className="primary pay" disabled={!!busy} onClick={() => run('Confirmando', () => ch.send(c, 'nieta', 'remesa', 'confirm', [latest.id]))}>
                Recibí
              </button>
              <button className="danger" disabled={!!busy} onClick={() => run('Abriendo disputa', () => ch.send(c, 'nieta', 'remesa', 'dispute', [latest.id]))}>
                No me llegó
              </button>
            </div>
          )}
        </>
      )}
      {!latest && !incoming && <p className="muted">Aún no hay envíos.</p>}
    </div>
  );
}

// ---------- Preparar (setup) ----------

function Preparar({ ctx, setCfg }) {
  const { c, cfg, state, busy, run, refresh } = ctx;
  const [rows, setRows] = useState(null);
  const [log, setLog] = useState([]);
  const [usd, setUsd] = useState(cfg.usd);
  const [remesa, setRemesa] = useState(cfg.remesa);
  const [showKeys, setShowKeys] = useState(false);
  const [keysText, setKeysText] = useState(() => JSON.stringify(cfg.keys, null, 2));
  const importKeys = () => {
    try {
      const keys = JSON.parse(keysText);
      if (!ch.ROLES.every((r) => /^0x[0-9a-fA-F]{64}$/.test(keys[r] ?? ''))) throw new Error();
      // The cashier network key (bank) travels with the export, so another device can read encrypted CLABEs.
      LS.set('remesa.keys', { ...Object.fromEntries(ch.ROLES.map((r) => [r, keys[r]])), ...(keys.bank ? { bank: keys.bank } : {}) });
      location.reload();
    } catch {
      alert('Texto inválido: debe ser el JSON exportado con las 4 cuentas.');
    }
  };
  const ready = !!(cfg.usd && cfg.remesa);

  useEffect(() => {
    if (!ready) return;
    ch.readBalances(c).then(setRows).catch(() => setRows(null));
  }, [c, ready, state?.nextId, busy]);

  const switchMode = (mode) => {
    LS.set('remesa.mode', mode);
    location.reload();
  };
  const save = (a = { usd: usd.trim(), remesa: remesa.trim() }) => {
    LS.set('remesa.testnet', a);
    loadConfig().then(setCfg);
  };
  const deploy = () =>
    run('Desplegando contratos', async () => {
      const a = await ch.deployDemo(c, (l) => setLog((x) => [...x, l]));
      setUsd(a.usd);
      setRemesa(a.remesa);
      save(a);
    });

  return (
    <div className="screen wide">
      <h2>Preparar la demo</h2>
      <div className="actions">
        <button className={cfg.mode === 'local' ? 'primary' : ''} onClick={() => switchMode('local')}>
          Cadena local
        </button>
        <button className={cfg.mode === 'testnet' ? 'primary' : ''} onClick={() => switchMode('testnet')}>
          Polkadot Hub TestNet
        </button>
      </div>

      {cfg.mode === 'local' && (
        <p className="muted">
          Cadena local de prueba (Ganache). Se arranca con <code>npm run demo</code>, que ya despliega los contratos y deja la demo lista.
        </p>
      )}

      {cfg.mode === 'testnet' && (
        <div className="card">
          <p>
            1. Pide PAS en el{' '}
            <a href="https://faucet.polkadot.io" target="_blank" rel="noreferrer">
              faucet
            </a>{' '}
            (Paseo → Asset Hub 1000) para la abuelita: <code className="mono">{c.addr.abuelita}</code>
          </p>
          <p>2. Despliega los contratos desde aquí (firma la abuelita y queda como reporter), o con Remix + MetaMask y pega las direcciones abajo.</p>
          <details className="help">
            <summary>Desplegar con Remix</summary>
            <p>
              Compilador <strong>0.8.28</strong>, sin optimizador. Entorno <strong>Injected Provider - MetaMask</strong> en la red 420420417. Despliega primero{' '}
              <code>MockUSD</code> y luego <code>Remesa</code> con estos datos:
            </p>
            <div className="row"><span>token_</span><code className="mono">la dirección de MockUSD</code></div>
            <div className="row"><span>referenceRate_</span><code className="mono">{String(ch.DEMO.referenceRate)}</code></div>
            <div className="row"><span>reporter_</span><code className="mono">{c.addr.abuelita}</code></div>
            <small className="muted">reporter_ es la cuenta que administra (aprueba cajeros, publica la llave de cifrado). Debe ser la abuelita de este navegador para que "Preparar demo" funcione.</small>
          </details>
          <button className={ready ? '' : 'primary'} disabled={!!busy} onClick={deploy}>
            Desplegar contratos
          </button>
          {!ready && log.length > 0 && <pre className="log">{log.join('\n')}</pre>}
          <label>
            Dirección de MockUSD
            <input className="mono" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="0x…" />
          </label>
          <label>
            Dirección de Remesa
            <input className="mono" value={remesa} onChange={(e) => setRemesa(e.target.value)} placeholder="0x…" />
          </label>
          <button onClick={() => save()}>Guardar direcciones</button>
          <p>3. Toca "Preparar demo". La abuelita reparte PAS, aprueba a Chelsea y a Rubén como cajeros y los registra.</p>
        </div>
      )}

      {ready && (
        <>
          <button className="primary" disabled={!!busy} onClick={() =>
              run('Preparando demo', async () => {
                await ch.setupDemo(c, (l) => setLog((x) => [...x, l]));
                // setupDemo may create the cashier key: keep it in this browser (testnet only; local lives in local.json).
                if (cfg.mode === 'testnet') LS.set('remesa.keys', cfg.keys);
              })
            }>
            Preparar demo
          </button>
          {log.length > 0 && <pre className="log">{log.join('\n')}</pre>}
          {cfg.mode === 'local' && (
            <button
              disabled={!!busy}
              onClick={async () => {
                await c.pub.request({ method: 'evm_increaseTime', params: [16 * 60] });
                await c.pub.request({ method: 'evm_mine', params: [] });
                refresh();
              }}
            >
              ⏩ Adelantar el reloj 16 min (probar caducidad y reasignación)
            </button>
          )}
          {cfg.mode === 'local' && (
            <button
              disabled={!!busy}
              onClick={() =>
                run('Liberando envíos sin confirmar', async () => {
                  await c.pub.request({ method: 'evm_increaseTime', params: [24 * 60 * 60] });
                  await c.pub.request({ method: 'evm_mine', params: [] });
                  await ch.autoReleaseTick(c, (l) => setLog((x) => [...x, l]));
                })
              }
            >
              ⏩ Adelantar el reloj 24 h (probar la liberación automática)
            </button>
          )}
          <table className="accounts">
            <thead>
              <tr>
                <th>Cuenta</th>
                <th>Dirección</th>
                <th>PAS</th>
                <th>mUSD</th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => (
                <tr key={r.role}>
                  <td>{ROLE_ES[r.role]}</td>
                  <td className="mono">
                    <TxAddr cfg={cfg} a={r.address} />
                  </td>
                  <td className={r.pas < ch.parseUnits('0.2', 18) ? 'bad' : ''}>{Number(ch.formatUnits(r.pas, 18)).toFixed(3)}</td>
                  <td>{Number(ch.formatUnits(r.usd, 18)).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {state && (
            <p className="muted">
              Referencia en el contrato: {ch.fmtRate(state.referenceRate)} MXN/USD. La mantiene al día el bot de precio con el FIX de Banxico (
              <code>pnpm precio</code>), que también ajusta al cajero MX.
            </p>
          )}
        </>
      )}

      {cfg.mode === 'testnet' && (
        <>
          <button onClick={() => setShowKeys((s) => !s)}>{showKeys ? 'Ocultar' : 'Exportar'} cuentas de demo</button>
          {showKeys && (
            <>
              <p className="bad">Solo red de pruebas. Guarda este texto si vas a borrar los datos del navegador.</p>
              <p className="muted">Para usar las mismas cuentas en otro dispositivo, pega aquí el texto exportado y toca "Importar".</p>
              <textarea className="mono" rows={6} value={keysText} onChange={(e) => setKeysText(e.target.value)} />
              <button onClick={importKeys}>Importar cuentas</button>
            </>
          )}
        </>
      )}
    </div>
  );
}

function TxAddr({ cfg, a }) {
  return cfg.explorer ? (
    <a href={`${cfg.explorer}/address/${a}`} target="_blank" rel="noreferrer">
      {short(a)}
    </a>
  ) : (
    short(a)
  );
}
