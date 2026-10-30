/**
 * Players ≥ 0.2.92 restart every night at 04:30 Budapest time (+0–20 min per
 * unit, retried until 05:30), and from 0.2.99 every restart logs a
 * "shutdown_clean" + "boot" pair in the tamper log. Those are expected, so the
 * log hides them by default. A power loss in the same window is never hidden.
 */
const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Budapest", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function isNightlyRestartEvent(type: string, at: string | Date): boolean {
  if (type !== "boot" && type !== "shutdown_clean") return false;
  const t = hhmm.format(new Date(at));
  return t >= "04:25" && t < "05:45";
}
