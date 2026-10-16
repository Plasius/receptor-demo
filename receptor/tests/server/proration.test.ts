import { describe, expect, it } from "vitest";
import { chargeForMonth, isPeriodFee } from "@/server/invoicing/proration";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const OCT = [d("2026-10-01"), d("2026-11-01")] as const;
const NOV = [d("2026-11-01"), d("2026-12-01")] as const;
const DEC = [d("2026-12-01"), d("2027-01-01")] as const;

/** endInclusive as written on the order; stored end is exclusive. */
function campaign(start: string, endInclusive: string, extra: Partial<{ status: string; cancelledAt: Date }> = {}) {
  const endDate = new Date(d(endInclusive).getTime() + 86_400_000);
  return {
    priceMinor: 3_100_000,
    agencyFeeMinor: 310_000,
    startDate: d(start),
    endDate,
    status: extra.status ?? "confirmed",
    cancelledAt: extra.cancelledAt ?? null,
  };
}

describe("isPeriodFee (≤ 1 month → fee for the whole period)", () => {
  it("up to one month is a period fee; a day longer is monthly", () => {
    expect(isPeriodFee(campaign("2026-10-16", "2026-10-29"))).toBe(true);
    expect(isPeriodFee(campaign("2026-10-16", "2026-11-15"))).toBe(true);
    expect(isPeriodFee(campaign("2026-10-16", "2026-11-16"))).toBe(false);
    expect(isPeriodFee(campaign("2026-10-01", "2026-11-30"))).toBe(false);
  });
});

describe("chargeForMonth", () => {
  it("bills a two-week campaign's whole fee in its month, not a share of a monthly fee", () => {
    const c = campaign("2026-10-12", "2026-10-25");
    expect(chargeForMonth(c, ...OCT)).toMatchObject({ amountMinor: 3_100_000, agencyFeeMinor: 310_000, basis: "period" });
  });

  it("splits a period fee across two calendar months by days, adding up exactly", () => {
    const c = campaign("2026-10-16", "2026-11-15"); // 31 days: 16 in Oct, 15 in Nov
    const oct = chargeForMonth(c, ...OCT);
    const nov = chargeForMonth(c, ...NOV);
    expect(oct.amountMinor).toBe(1_600_000);
    expect(nov.amountMinor).toBe(1_500_000);
    expect(oct.amountMinor + nov.amountMinor).toBe(c.priceMinor);
    expect(oct.agencyFeeMinor + nov.agencyFeeMinor).toBe(c.agencyFeeMinor);
  });

  it("keeps the monthly fee for longer campaigns", () => {
    const c = campaign("2026-10-01", "2026-11-30");
    expect(chargeForMonth(c, ...OCT)).toMatchObject({ amountMinor: 3_100_000, agencyFeeMinor: 310_000, basis: "month" });
    expect(chargeForMonth(c, ...NOV).amountMinor).toBe(3_100_000);
    expect(chargeForMonth(c, ...DEC).amountMinor).toBe(0);
  });

  it("bills a cancelled period campaign only for the days it ran", () => {
    // 31-day campaign cancelled on 20 Oct: 16–20 Oct ran (5 days).
    const c = campaign("2026-10-16", "2026-11-15", { status: "cancelled", cancelledAt: d("2026-10-20") });
    expect(chargeForMonth(c, ...OCT).amountMinor).toBe(500_000);
    expect(chargeForMonth(c, ...OCT).agencyFeeMinor).toBe(50_000);
    expect(chargeForMonth(c, ...NOV).amountMinor).toBe(0);
  });
});
