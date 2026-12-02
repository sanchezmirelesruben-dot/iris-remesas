import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecurring, dayFor, isDue, markDone, monthKey, nextDue } from '../src/recurring.js';

const d = (y, m, day, h = 12) => new Date(y, m - 1, day, h);

test('a monthly transfer created today is done for this month and due next month on the same day', () => {
  const now = d(2026, 12, 2);
  const [item] = addRecurring([], { key: 'maria', amount: '200', day: dayFor(now) }, now);
  assert.equal(item.day, 2);
  assert.equal(item.lastDone, '2026-12');
  assert.equal(isDue(item, now), false);
  assert.deepEqual(nextDue(item, now), d(2027, 1, 2, 9)); // December rolls over to January
  assert.equal(isDue(item, d(2027, 1, 1)), false);
  assert.equal(isDue(item, d(2027, 1, 2)), true);
  assert.equal(isDue(item, d(2027, 1, 20)), true, 'still due later in the month until it is sent');
  assert.equal(isDue(markDone([item], 'maria', d(2027, 1, 20))[0], d(2027, 1, 25)), false);
});

test('days are capped at 28 and one transfer per recipient', () => {
  assert.equal(dayFor(d(2026, 1, 31)), 28);
  let list = addRecurring([], { key: 'maria', amount: '100', day: 31 }, d(2026, 1, 1));
  assert.equal(list[0].day, 28);
  list = addRecurring(list, { key: 'maria', amount: '150', day: 5 }, d(2026, 1, 2));
  assert.equal(list.length, 1);
  assert.equal(list[0].amount, '150');
});

test('nextDue: a pending one later this month fires this month at 9:00', () => {
  const item = { day: 15, lastDone: '2026-11' };
  assert.deepEqual(nextDue(item, d(2026, 12, 10)), d(2026, 12, 15, 9));
  assert.deepEqual(nextDue(item, d(2026, 12, 16)), d(2027, 1, 15, 9)); // past and pending: the screen notice covers it
  assert.equal(monthKey(d(2026, 3, 1)), '2026-03');
});
