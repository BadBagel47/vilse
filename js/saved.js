// Saved trips (F-027) and chosen times (F-009): when a trip runs next and how to say it.
// Times are Swedish time, whatever time zone the phone is set to. No DOM here.

const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
});
const WEEKDAY = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Now in Swedish time: { date: '2026-12-09', time: '18:05', weekday: 3 } (Monday = 1). */
export function swedishNow(now = new Date()) {
  const p = Object.fromEntries(parts.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: WEEKDAY[p.weekday] };
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * A saved trip's time, one of:
 *   null                                              no time: search from now
 *   { mode: 'dep'|'arr', time: 'HH:MM', date }        once
 *   { mode: 'dep'|'arr', time: 'HH:MM', days: [1..7] } on these weekdays
 * Returns the search time { mode, date, time, past } for the next occurrence, or null for "now".
 */
export function nextOccurrence(when, now = new Date()) {
  if (!when || !TIME_RE.test(when.time || '')) return null;
  const today = swedishNow(now);
  if (when.date) {
    const past = when.date < today.date || (when.date === today.date && when.time <= today.time);
    return { mode: when.mode, date: when.date, time: when.time, past };
  }
  const days = Array.isArray(when.days) ? when.days : [];
  if (!days.length) return null;
  for (let i = 0; i <= 7; i++) {
    const weekday = ((today.weekday - 1 + i) % 7) + 1;
    if (!days.includes(weekday)) continue;
    if (i === 0 && when.time <= today.time) continue;
    return { mode: when.mode, date: addDays(today.date, i), time: when.time, past: false };
  }
  return null;
}

const DAY_NAMES = ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'];
const MONTHS = ['jan', 'feb', 'mars', 'april', 'maj', 'juni', 'juli', 'aug', 'sep', 'okt', 'nov', 'dec'];

export function describeDays(days) {
  const set = [...new Set(days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  const key = set.join(',');
  if (key === '1,2,3,4,5,6,7') return 'alla dagar';
  if (key === '1,2,3,4,5') return 'vardagar';
  if (key === '6,7') return 'helger';
  return set.map((d) => DAY_NAMES[d - 1]).join(', ');
}

/** "15 dec" (or "15 dec 2027" another year), "i dag", "i morgon". */
export function describeDate(date, now = new Date()) {
  const today = swedishNow(now).date;
  if (date === today) return 'i dag';
  if (date === addDays(today, 1)) return 'i morgon';
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${String(y) !== today.slice(0, 4) ? ` ${y}` : ''}`;
}

/** "Avgår 07:30, vardagar", "Framme 14:00, 15 dec", or "Ingen tid". */
export function describeWhen(when, now = new Date()) {
  if (!when || !TIME_RE.test(when.time || '')) return 'Ingen tid';
  const verb = when.mode === 'arr' ? 'Framme' : 'Avgår';
  if (when.date) return `${verb} ${when.time}, ${describeDate(when.date, now)}`;
  return `${verb} ${when.time}, ${describeDays(when.days || [])}`;
}

/** Text for a chosen search time, e.g. "Avgår i morgon 07:30" or "Avgår nu". */
export function describeSearchTime(t, now = new Date()) {
  if (!t) return 'Avgår nu';
  const verb = t.mode === 'arr' ? 'Framme' : 'Avgår';
  return `${verb} ${describeDate(t.date, now)} ${t.time}`;
}

/** Checks a saved trip from the form; returns an error text or ''. */
export function validateTrip(trip) {
  if (!trip.name || !trip.name.trim()) return 'Ge resan ett namn.';
  if (trip.name.trim().length > 60) return 'Namnet får vara högst 60 tecken.';
  const w = trip.when;
  if (!w) return '';
  if (!TIME_RE.test(w.time || '')) return 'Ange en tid.';
  if ('date' in w && !DATE_RE.test(w.date || '')) return 'Ange ett datum.';
  if ('days' in w && !(Array.isArray(w.days) && w.days.length)) return 'Välj minst en veckodag.';
  return '';
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** The next `count` dates from today as [value, text]: "i dag", "i morgon", "fre 11 dec" … */
export function dateChoices(count = 60, now = new Date()) {
  const today = swedishNow(now);
  const out = [];
  for (let i = 0; i < count; i++) {
    const date = addDays(today.date, i);
    const weekday = ((today.weekday - 1 + i) % 7) + 1;
    const text = i === 0 ? 'i dag' : i === 1 ? 'i morgon' : `${DAY_NAMES[weekday - 1]} ${describeDate(date, now)}`;
    out.push([date, text]);
  }
  return out;
}
