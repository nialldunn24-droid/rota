/**
 * Date helpers. Service dates are calendar dates in the UK ("YYYY-MM-DD"),
 * handled as strings so no timezone conversion can shift them.
 */
export type ISODate = string;
export const UK_TZ = "Europe/London";

export function isISODate(s: string): s is ISODate {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export function addDays(d: ISODate, days: number): ISODate {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}

/** ISO weekday 1 (Mon) .. 7 (Sun). */
export function isoWeekday(d: ISODate): number {
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
}

export function nextWeekdayOnOrAfter(d: ISODate, isoDow: number): ISODate {
  return addDays(d, (isoDow - isoWeekday(d) + 7) % 7);
}

/** Today's date in the UK. */
export function ukToday(now: Date = new Date()): ISODate {
  return new Intl.DateTimeFormat("en-CA", { timeZone: UK_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** UTC instant for a UK wall-clock time on a date (handles BST/GMT). */
export function ukWallClockToInstant(d: ISODate, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const guess = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), h, m);
  // Find the offset the UK has at that moment, then correct.
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: UK_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(guess));
  const lh = Number(parts.find((p) => p.type === "hour")!.value);
  const lm = Number(parts.find((p) => p.type === "minute")!.value);
  const offsetMin = (lh * 60 + lm) - (h * 60 + m);
  const normalised = ((offsetMin + 720) % 1440 + 1440) % 1440 - 720;
  return new Date(guess - normalised * 60000);
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Thu 4 Sep" (design format; ICU's en-GB would give "Sept"). */
export function formatDay(d: ISODate): string {
  const t = new Date(`${d}T00:00:00Z`);
  return `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;
}
/** "Thursday 4 September" */
export function formatDayLong(d: ISODate): string {
  const t = new Date(`${d}T00:00:00Z`);
  return `${DAYS_LONG[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS_LONG[t.getUTCMonth()]}`;
}
/** "4 Sep" */
export function formatShortDate(d: ISODate): string {
  const t = new Date(`${d}T00:00:00Z`);
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;
}
export function formatTime(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: UK_TZ }).format(new Date(iso));
}

/** The Sunday on or before `d`: weekly payouts cover jobs completed up to then. */
export function lastSundayOnOrBefore(d: ISODate): ISODate {
  return addDays(d, -(isoWeekday(d) % 7));
}

/**
 * Converts an <input type="datetime-local"> value ("2026-12-24T09:30"), which
 * staff enter in UK time, to a UTC ISO timestamp regardless of server zone.
 */
export function londonLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as number[];
  const asUtc = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: UK_TZ, hour: "numeric", hourCycle: "h23", minute: "numeric" }).formatToParts(new Date(asUtc));
  const lh = Number(parts.find((p) => p.type === "hour")!.value), lm = Number(parts.find((p) => p.type === "minute")!.value);
  let offsetMin = (lh * 60 + lm) - (h! * 60 + mi!);
  if (offsetMin > 720) offsetMin -= 1440; else if (offsetMin < -720) offsetMin += 1440;
  return new Date(asUtc - offsetMin * 60_000).toISOString();
}

/** UTC ISO timestamp -> datetime-local value in UK time. */
export function isoToLondonLocal(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: UK_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
