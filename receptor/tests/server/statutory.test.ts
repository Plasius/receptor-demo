import { describe, expect, it } from "vitest";
import { nextMonthlyDue, nextAnnualDue, computeStatutoryEscalationTier } from "@/server/compliance/statutory";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("nextMonthlyDue (REQ-M8-06)", () => {
  it("returns this month's occurrence when still upcoming", () => {
    expect(nextMonthlyDue(20, d("2026-08-05")).toISOString().slice(0, 10)).toBe("2026-08-20");
  });

  it("rolls over to next month once this month's day has passed", () => {
    expect(nextMonthlyDue(20, d("2026-08-21")).toISOString().slice(0, 10)).toBe("2026-09-20");
  });

  it("treats the due date itself as already passed (rolls to next month)", () => {
    expect(nextMonthlyDue(20, d("2026-08-20")).toISOString().slice(0, 10)).toBe("2026-09-20");
  });
});

describe("nextAnnualDue (REQ-M8-06)", () => {
  it("returns this year's occurrence when still upcoming", () => {
    expect(nextAnnualDue(5, 31, d("2026-01-01")).toISOString().slice(0, 10)).toBe("2026-05-31");
  });

  it("rolls over to next year once this year's date has passed", () => {
    expect(nextAnnualDue(5, 31, d("2026-06-01")).toISOString().slice(0, 10)).toBe("2027-05-31");
  });
});

describe("computeStatutoryEscalationTier", () => {
  it("is tier 3 within 14 days", () => {
    expect(computeStatutoryEscalationTier(d("2026-08-10"), d("2026-08-01"))).toBe(3);
  });

  it("is tier 2 within 30 days but beyond 14", () => {
    expect(computeStatutoryEscalationTier(d("2026-08-25"), d("2026-08-01"))).toBe(2);
  });

  it("is tier 1 beyond 30 days", () => {
    expect(computeStatutoryEscalationTier(d("2026-10-01"), d("2026-08-01"))).toBe(1);
  });
});
