import { describe, expect, it } from "vitest";
import { computeCapexTotalMinor, computeMonthlyAmortizationMinor } from "@/server/finance/capex";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const baseCapex = {
  purchaseMinor: 1_200_000_00,
  installationMinor: 100_000_00,
  cablingMinor: 50_000_00,
  ancillaryMinor: 50_000_00,
  usefulLifeMonths: 12,
  purchaseDate: d("2026-01-15"),
};

describe("computeCapexTotalMinor", () => {
  it("sums all four components", () => {
    expect(computeCapexTotalMinor(baseCapex)).toBe(1_400_000_00);
  });
});

describe("computeMonthlyAmortizationMinor (REQ-M2-02)", () => {
  it("is null before the purchase month", () => {
    expect(computeMonthlyAmortizationMinor(baseCapex, d("2025-12-01"))).toBeNull();
  });

  it("amortizes starting the purchase month, regardless of the day within that month", () => {
    const result = computeMonthlyAmortizationMinor(baseCapex, d("2026-01-01"));
    expect(result).toBe(Math.round(1_400_000_00 / 12));
  });

  it("keeps amortizing through the last month of the useful life", () => {
    // Vásárlás 2026-01, 12 hónap élettartam -> utolsó hónap 2026-12.
    expect(computeMonthlyAmortizationMinor(baseCapex, d("2026-12-01"))).not.toBeNull();
  });

  it("stops amortizing once the useful life has fully elapsed", () => {
    expect(computeMonthlyAmortizationMinor(baseCapex, d("2027-01-01"))).toBeNull();
  });

  it("is null for a zero-cost record", () => {
    const zero = { ...baseCapex, purchaseMinor: 0, installationMinor: 0, cablingMinor: 0, ancillaryMinor: 0 };
    expect(computeMonthlyAmortizationMinor(zero, d("2026-01-01"))).toBeNull();
  });
});
