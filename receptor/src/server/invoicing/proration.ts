import { daysBetween } from "@/lib/dates";

const DAY_MS = 24 * 60 * 60 * 1000;

export type BillableCampaign = {
  priceMinor: number;
  startDate: Date;
  /** Exclusive, as stored: [startDate, endDate). */
  endDate: Date;
  status: string;
  cancelledAt: Date | null;
};

export type MonthCharge = {
  /** Days the campaign is (or was) on air in the month. */
  days: number;
  daysInMonth: number;
  amountMinor: number;
};

/**
 * When the campaign stops being billable: its end, or — once cancelled — the
 * end of the cancellation day (that day still counts as run). A cancelled
 * campaign with no recorded cancellation day (cancelled before this rule
 * existed) never bills.
 */
export function billableEnd(c: Pick<BillableCampaign, "endDate" | "status" | "cancelledAt">): Date | null {
  if (c.status !== "cancelled") return c.endDate;
  if (!c.cancelledAt) return null;
  const dayAfterCancel = new Date(
    Date.UTC(c.cancelledAt.getUTCFullYear(), c.cancelledAt.getUTCMonth(), c.cancelledAt.getUTCDate()) + DAY_MS,
  );
  return dayAfterCancel < c.endDate ? dayAfterCancel : c.endDate;
}

/**
 * One month's charge, pro rata by day: the monthly fee × days on air in the
 * month / days in the month. A full month is exactly the monthly fee; a start,
 * end or cancellation month is its share. Billed in advance at the start of
 * the month — a later cancellation lowers it (see refreshMonthInvoice).
 */
export function chargeForMonth(c: BillableCampaign, monthStart: Date, monthEnd: Date): MonthCharge {
  const daysInMonth = daysBetween(monthStart, monthEnd);
  const end = billableEnd(c);
  if (!end) return { days: 0, daysInMonth, amountMinor: 0 };

  const from = c.startDate > monthStart ? c.startDate : monthStart;
  const to = end < monthEnd ? end : monthEnd;
  const days = to > from ? daysBetween(from, to) : 0;
  const amountMinor = days >= daysInMonth ? c.priceMinor : Math.round((c.priceMinor * days) / daysInMonth);
  return { days, daysInMonth, amountMinor };
}
