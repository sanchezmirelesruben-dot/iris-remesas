// "Resumen mensual": what an account sent and received each month, from its own history (both directions), and
// the approximate saving against a traditional remittance (5–7%), counting the cashiers' margin capped by the
// contract. Pure: Movimientos feeds it the rows it already read.
import { RATE_SCALE, marginBps, savingVsTraditional } from './chain.js';

export const MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const DONE = ['Paid', 'Confirmed'];

/// The last `months` months, oldest first: { key: '2026-12', label: 'dic', year, sentUSD, gotMXN, invSentMXN,
/// invGotUSD, count, saving: [lo, hi] (USD) }.
export function monthlySummary(rows, me, { referenceRate = 0n, maxSpreadBps = 150n, months = 6, now = new Date() } = {}) {
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: MONTHS_ES[d.getMonth()], year: d.getFullYear(), sentUSD: 0n, gotMXN: 0n, invSentMXN: 0n, invGotUSD: 0n, count: 0, saving: [0n, 0n] });
  }
  const byKey = new Map(out.map((m) => [m.key, m]));
  for (const t of rows) {
    const d = new Date(Number(t.createdAt) * 1000);
    const m = byKey.get(`${d.getFullYear()}-${d.getMonth()}`);
    if (!m || t.statusName === 'Expired') continue;
    const inv = t.dir === 'mx2us';
    if (t.sender === me) {
      m.count++;
      if (inv) m.invSentMXN += t.amountMXN;
      else {
        m.sentUSD += t.amountUSD;
        if (DONE.includes(t.statusName) && referenceRate > 0n && t.amountUSD > 0n) {
          const rate = (t.amountMXN * RATE_SCALE) / t.amountUSD;
          const [lo, hi] = savingVsTraditional(t.amountUSD, Math.min(marginBps(rate, referenceRate), Number(maxSpreadBps)));
          m.saving = [m.saving[0] + lo, m.saving[1] + hi];
        }
      }
    } else if (t.recipient === me && DONE.includes(t.statusName)) {
      m.count++;
      if (inv) m.invGotUSD += t.amountUSD;
      else m.gotMXN += t.amountMXN;
    }
  }
  return out;
}
