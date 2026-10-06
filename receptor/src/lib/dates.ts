import {
  addDays,
  differenceInCalendarDays,
  formatISO,
  isBefore,
  max as dateMax,
  min as dateMin,
  parseISO,
} from "date-fns";

export const TIMEZONE = "Europe/Budapest";

export { addDays };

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
  if (typeof date === "string") {
    // Egy puszta "ÉÉÉÉ-HH-NN" stringet (pl. <input type="date"> értéke) a
    // date-fns parseISO a szerver HELYI időzónájában éjfélként értelmez, nem
    // UTC-ként — ez Europe/Budapest-en (UTC+2/+1) egy nappal korábbi UTC
    // dátumot ad vissza. Ezt a leggyakoribb esetet explicit UTC-ként
    // parse-oljuk; a többi (idő-/zóna-komponenst tartalmazó) formátum
    // marad a parseISO + UTC-újraépítés útján.
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch;
      return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    }
  }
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

/** `date`-hez `days` MUNKANAPot ad hozzá (hétvége kihagyva; munkaszüneti napok nélkül). */
export function addWorkingDays(date: Date, days: number): Date {
  let result = date;
  let added = 0;
  while (added < days) {
    result = addDays(result, 1);
    const weekday = result.getUTCDay();
    if (weekday !== 0 && weekday !== 6) added++;
  }
  return result;
}

/**
 * UTC-midnight days in [start, end). Stepped in UTC on purpose: date-fns'
 * eachDayOfInterval works in local time and would shift every day on a
 * non-UTC machine.
 */
export function daysInRange(start: Date, end: Date): Date[] {
  const days: Date[] = [];
  for (let t = start.getTime(); t < end.getTime(); t += 24 * 60 * 60 * 1000) days.push(new Date(t));
  return days;
}
