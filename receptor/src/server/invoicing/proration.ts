import { daysBetween } from "@/lib/dates";

const DAY_MS = 24 * 60 * 60 * 1000;

export type BillableCampaign = {
  /** Hirdetési díj / időszak — see isPeriodFee for which period. */
  priceMinor: number;
  /** Ügynökségi megbízási díj for the same period; netted against our invoice. */
  agencyFeeMinor?: number;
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
  /** Advertising fee billed for the month (our invoice, in full). */
  amountMinor: number;
  /** Agency fee falling in the month — netted, so the agency transfers amount − fee. */
  agencyFeeMinor: number;
  /** Whether the fees are for the whole campaign ("period") or per calendar month. */
  basis: "period" | "month";
};

/**
 * A campaign of at most one month (e.g. 16 Oct – 15 Nov) is sold at one fee
 * for the whole period; a longer one at a monthly fee.
 */
export function isPeriodFee(c: Pick<BillableCampaign, "startDate" | "endDate">): boolean {
  const oneMonthLater = new Date(
    Date.UTC(c.startDate.getUTCFullYear(), c.startDate.getUTCMonth() + 1, c.startDate.getUTCDate()),
  );
  return c.endDate <= oneMonthLater;
}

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
 * One month's charge, billed in advance at the start of the month; a later
 * cancellation lowers it (see refreshMonthInvoice). Both fees follow the same rule:
 *
 * - campaign of at most one month: the fee is for the whole period, split
 *   between the calendar months it touches by days on air (a whole-period
 *   campaign inside one month bills the full fee, however short);
 * - longer campaign: the fee is monthly — a full month is exactly the fee, a
 *   start, end or cancellation month its share by days.
 */
export function chargeForMonth(c: BillableCampaign, monthStart: Date, monthEnd: Date): MonthCharge {
  const daysInMonth = daysBetween(monthStart, monthEnd);
  const basis = isPeriodFee(c) ? "period" : "month";
  const agencyFee = c.agencyFeeMinor ?? 0;
  const end = billableEnd(c);
  if (!end) return { days: 0, daysInMonth, amountMinor: 0, agencyFeeMinor: 0, basis };

  const from = c.startDate > monthStart ? c.startDate : monthStart;
  const to = end < monthEnd ? end : monthEnd;
  const days = to > from ? daysBetween(from, to) : 0;

  if (basis === "period") {
    // Shares by cumulative rounding, so the months always add up to the fee exactly.
    const totalDays = daysBetween(c.startDate, c.endDate);
    const runDaysBefore = (t: Date) => {
      const until = t < end ? t : end;
      return until > c.startDate ? daysBetween(c.startDate, until) : 0;
    };
    const share = (fee: number) =>
      totalDays <= 0
        ? 0
        : Math.round((fee * runDaysBefore(monthEnd)) / totalDays) - Math.round((fee * runDaysBefore(monthStart)) / totalDays);
    return { days, daysInMonth, amountMinor: share(c.priceMinor), agencyFeeMinor: share(agencyFee), basis };
  }

  const monthly = (fee: number) => (days >= daysInMonth ? fee : Math.round((fee * days) / daysInMonth));
  return { days, daysInMonth, amountMinor: monthly(c.priceMinor), agencyFeeMinor: monthly(agencyFee), basis };
}
