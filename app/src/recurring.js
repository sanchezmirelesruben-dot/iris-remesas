// Monthly transfers ("Envíos programados"): remembered on this device only, like contacts. Nothing is sent by
// itself: on the day, the app reminds the person (screen notice and, with notifications on, a phone notification)
// and opens the send form filled in; the person still confirms and signs.

export const MAX_DAY = 28; // every month has a day 28
export const REMIND_HOUR = 9; // the reminder fires at 9:00 local time

export const recurringKey = (owner) => `iris.recurring.${owner}`;

/// "2026-12" for a date: one reminder and one "done" per month.
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/// Day of the month for a new monthly transfer: today, at most the 28th.
export const dayFor = (d = new Date()) => Math.min(d.getDate(), MAX_DAY);

/// True when this month's transfer is due (its day came) and was not sent yet.
export const isDue = (item, now = new Date()) => item.lastDone !== monthKey(now) && now.getDate() >= item.day;

/// When the next reminder should fire: this month's day at 9:00 if it is still pending and ahead, else next month's.
export function nextDue(item, now = new Date()) {
  const at = (y, m) => new Date(y, m, item.day, REMIND_HOUR, 0, 0, 0);
  const thisMonth = at(now.getFullYear(), now.getMonth());
  if (item.lastDone !== monthKey(now) && thisMonth > now) return thisMonth;
  return at(now.getFullYear(), now.getMonth() + 1);
}

/// Adds (or replaces) the monthly transfer to `key`.
export function addRecurring(list, { key, amount, day }, now = new Date()) {
  const item = { id: `${key}-${now.getTime()}`, key, amount, day: Math.max(1, Math.min(MAX_DAY, day)), createdAt: now.getTime(), lastDone: monthKey(now) };
  return [item, ...list.filter((x) => x.key !== key)];
}

/// After a transfer to `key` is sent: this month's one is done.
export const markDone = (list, key, now = new Date()) => list.map((x) => (x.key === key ? { ...x, lastDone: monthKey(now) } : x));
