import NAMEDAYS from "./namedays.json";

/**
 * Hungarian name days, bundled so the info screen needs no external service
 * for them. Data: the `nevnap` npm package (MIT, © 2021 David Uri), month ×
 * day lists of every name celebrated that day (main and secondary, unranked).
 */
const TABLE = NAMEDAYS as string[][][];

/** Calendar date in Budapest (the screen's local day, not the server's UTC day). */
export function budapestDateParts(now: Date): { year: number; month: number; day: number; weekday: string } {
  const parts = new Intl.DateTimeFormat("hu-HU", {
    timeZone: "Europe/Budapest",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "long",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { year: Number(get("year")), month: Number(get("month")), day: Number(get("day")), weekday: get("weekday") };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Names celebrated on a Budapest calendar day. In a leap year 24 February is
 * the leap day (no name day) and the rest of February shifts by one — Mátyás
 * moves to the 25th, as in Hungarian calendars.
 */
export function nameDaysOn(year: number, month: number, day: number): string[] {
  if (month === 2 && isLeapYear(year)) {
    if (day === 24) return [];
    if (day > 24) return TABLE[1][day - 2] ?? [];
  }
  return TABLE[month - 1]?.[day - 1] ?? [];
}
