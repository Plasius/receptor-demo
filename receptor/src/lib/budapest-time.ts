/**
 * Campaign days are Budapest calendar days. Dates are stored date-only as
 * UTC midnight (2026-11-01T00:00Z means "1 November"); these helpers turn an
 * instant into the Budapest day it falls on, and a day into the instant it
 * starts in Budapest (2026-10-31T23:00Z in winter, 22:00Z in summer).
 */

const TZ = "Europe/Budapest";
const DAY_MS = 24 * 60 * 60 * 1000;

const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const offsetFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" });

/** The Budapest calendar day of an instant, as that day's UTC-midnight date. */
export function budapestDay(instant: Date): Date {
  const [y, m, d] = ymd.format(instant).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Minutes Budapest is ahead of UTC at an instant (60 in winter, 120 in summer). */
function offsetMinutes(instant: Date): number {
  const part = offsetFmt.formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = part.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** The instant a Budapest calendar day (given as its UTC-midnight date) begins. */
export function budapestDayStart(day: Date): Date {
  // DST switches at 01:00 UTC, never at local midnight, so the offset just
  // before UTC midnight is the one in force when the local day starts.
  const probe = new Date(day.getTime() - 3 * 60 * 60 * 1000);
  return new Date(day.getTime() - offsetMinutes(probe) * 60 * 1000);
}

export function addDays(day: Date, n: number): Date {
  return new Date(day.getTime() + n * DAY_MS);
}
