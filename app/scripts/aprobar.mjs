// Approves a cashier (Modo cajero in the app): "pnpm aprobar 0x…" (testnet) or "pnpm aprobar 0x… --local".
// The network administrator (the demo's abuelita, Remesa's reporter) signs approveCashier in Remesa and, if this
// deployment has it, in RemesaInversa. Approval is the human step (today the team; roadmap: Proof of Personhood).
// "--quitar" removes the approval. Keys come from app/.demo-keys.json (gitignored) and are never printed.
import fs from 'node:fs';
import { getAddress, isAddress } from 'viem';
import { connect, send, errorText, TESTNET } from '../src/chain.js';

const args = process.argv.slice(2);
const target = args.find((a) => a.startsWith('0x'));
const local = args.includes('--local');
const ok = !args.includes('--quitar');
if (!target || !isAddress(target)) {
  console.log('Uso: pnpm aprobar 0xDIRECCION [--local] [--quitar]');
  process.exit(1);
}
const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
let cfg;
if (local) cfg = read('../public/local.json');
else {
  const keys = read('../.demo-keys.json');
  const { usd, remesa, inversa } = read('../public/testnet.json');
  cfg = { ...TESTNET, usd, remesa, inversa, keys };
}
const c = connect(cfg);
const who = getAddress(target);
try {
  console.log(`${ok ? 'Aprobando' : 'Quitando la aprobación de'} ${who} en Remesa…`);
  await send(c, 'abuelita', 'remesa', 'approveCashier', [who, ok]);
  if (cfg.inversa) {
    console.log('…y en RemesaInversa (México → EE. UU.)…');
    await send(c, 'abuelita', 'inversa', 'approveCashier', [who, ok]);
  }
  console.log('Listo ✔ En la app, Perfil → Modo cajero ya muestra el registro.');
} catch (e) {
  console.error('No se pudo:', errorText(e));
  process.exitCode = 1;
}
