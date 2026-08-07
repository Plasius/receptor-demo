import "server-only";
import { daysBetween } from "@/lib/dates";

/**
 * REQ-M8-06: statutory (hatósági) határidők — a pontos magyar szabályozás
 * változhat, ezért ezek DOKUMENTÁLTAN egyszerűsített, tájékoztató jellegű
 * dátumok (ÁFA: tárgyhót követő hó 20., éves kötelezettségek: tárgyévet
 * követő év május 31.) — nem helyettesítik a könyvelő/adótanácsadó
 * megerősítését, csak azt biztosítják, hogy egyik statutory határidő se
 * maradjon felügyelet nélkül a rendszeren belül.
 */
export type StatutoryDeadlineType = {
  kind: string;
  entityId: string;
  label: string;
  nextDueAt: (from: Date) => Date;
};

/** A `from`-hoz képest legközelebbi jövőbeli (vagy azzal egyenlő) "minden hónap X. napja" időpont. */
export function nextMonthlyDue(day: number, from: Date): Date {
  const y = from.getUTCFullYear();
  const m = from.getUTCMonth();
  let candidate = new Date(Date.UTC(y, m, day));
  if (candidate <= from) candidate = new Date(Date.UTC(y, m + 1, day));
  return candidate;
}

/** A `from`-hoz képest legközelebbi jövőbeli (vagy azzal egyenlő) "minden év hónap/nap" időpont. */
export function nextAnnualDue(month: number, day: number, from: Date): Date {
  const y = from.getUTCFullYear();
  let candidate = new Date(Date.UTC(y, month - 1, day));
  if (candidate <= from) candidate = new Date(Date.UTC(y + 1, month - 1, day));
  return candidate;
}

export const STATUTORY_DEADLINE_TYPES: StatutoryDeadlineType[] = [
  {
    kind: "statutory_vat",
    entityId: "vat",
    label: "ÁFA-bevallás",
    nextDueAt: (from) => nextMonthlyDue(20, from),
  },
  {
    kind: "statutory_socho",
    entityId: "socho",
    label: "Szocho-bevallás",
    nextDueAt: (from) => nextMonthlyDue(12, from),
  },
  {
    kind: "statutory_tao",
    entityId: "tao",
    label: "TAO (társasági adó) bevallás",
    nextDueAt: (from) => nextAnnualDue(5, 31, from),
  },
  {
    kind: "statutory_annual_report",
    entityId: "annual_report",
    label: "Éves beszámoló letétbe helyezése",
    nextDueAt: (from) => nextAnnualDue(5, 31, from),
  },
  {
    kind: "statutory_ad_tax",
    entityId: "ad_tax",
    label: "Reklámadó-bevallás",
    nextDueAt: (from) => nextAnnualDue(5, 31, from),
  },
];

export function computeStatutoryEscalationTier(dueAt: Date, now: Date): number {
  const daysRemaining = daysBetween(now, dueAt);
  return daysRemaining <= 14 ? 3 : daysRemaining <= 30 ? 2 : 1;
}
