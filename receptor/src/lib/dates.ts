import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  formatISO,
  isBefore,
  isEqual,
  max as dateMax,
  min as dateMin,
  parseISO,
} from "date-fns";

export const TIMEZONE = "Europe/Budapest";

const DATE_FORMATTER = new Intl.DateTimeFormat("hu-HU", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DATETIME_FORMATTER = new Intl.DateTimeFormat("hu-HU", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** "2026. 08. 04." formátum, Europe/Budapest zónában megjelenítve. */
export function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? parseISO(date) : date;
  return DATE_FORMATTER.format(d);
}

export function formatDateTime(date: Date | string): string {
  const d = typeof date === "string" ? parseISO(date) : date;
  return DATETIME_FORMATTER.format(d);
}

export function toDateOnly(date: Date | string): Date {
  const d = typeof date === "string" ? parseISO(date) : date;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function toDateOnlyString(date: Date | string): string {
  return formatISO(toDateOnly(date), { representation: "date" });
}

/**
 * Két fél-nyitott [start, end) intervallum átfedésben van-e.
 * Érintkező intervallumok (aEnd === bStart) NEM ütköznek.
 */
export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return isBefore(aStart, bEnd) && isBefore(bStart, aEnd);
}

/** A [start, end) intervallum hossza napokban. */
export function daysBetween(start: Date, end: Date): number {
  return differenceInCalendarDays(end, start);
}

/** A két intervallum metszetének napjai. Üres tömb, ha nincs átfedés. */
export function overlapDays(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): number {
  if (!rangesOverlap(aStart, aEnd, bStart, bEnd)) return 0;
  const start = dateMax([aStart, bStart]);
  const end = dateMin([aEnd, bEnd]);
  return daysBetween(start, end);
}

export function monthRange(year: number, month0: number): { start: Date; end: Date } {
  // Direkt UTC-konstrukció, NEM a date-fns startOfMonth/endOfMonth — azok a
  // Date objektum helyi (szerver-időzóna szerinti) naptári napjával számolnak,
  // ami UTC éjféli határok esetén (nem-UTC szerver-időzónában) hibás, eltolt
  // határidőt adna.
  const start = new Date(Date.UTC(year, month0, 1));
  const end = new Date(Date.UTC(year, month0 + 1, 1));
  return { start, end };
}

export function daysInRange(start: Date, end: Date): Date[] {
  if (isEqual(start, end)) return [];
  return eachDayOfInterval({ start, end: addDays(end, -1) });
}
