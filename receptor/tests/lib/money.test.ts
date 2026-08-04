import { describe, expect, it } from "vitest";
import { formatMoney, formatPercent, grossFromNet, toMajor, toMinor, vatAmount } from "@/lib/money";

describe("toMinor / toMajor", () => {
  it("converts major (Ft) to minor (fillér) with rounding", () => {
    expect(toMinor(1234)).toBe(123400);
    expect(toMinor(1234.5)).toBe(123450);
    expect(toMinor(1234.999)).toBe(123500); // rounds to nearest fillér
  });

  it("round-trips through toMajor", () => {
    expect(toMajor(toMinor(1234))).toBe(1234);
  });
});

describe("VAT calculations (27% HUF standard rate)", () => {
  it("computes gross from net", () => {
    expect(grossFromNet(100000, 27)).toBe(127000);
  });

  it("computes the VAT amount as gross minus net", () => {
    expect(vatAmount(100000, 27)).toBe(27000);
  });

  it("rounds fractional fillér correctly instead of truncating", () => {
    // 333 * 1.27 = 422.91 -> rounds to 423
    expect(grossFromNet(333, 27)).toBe(423);
  });

  it("handles a 0% rate", () => {
    expect(grossFromNet(100000, 0)).toBe(100000);
    expect(vatAmount(100000, 0)).toBe(0);
  });
});

describe("formatMoney", () => {
  it("formats HUF fillér amounts using hu-HU grouping", () => {
    const formatted = formatMoney(123456700).replace(/\s/g, " ");
    expect(formatted).toBe("1 234 567 Ft");
  });

  it("formats non-HUF currencies as major units with the currency code", () => {
    const formatted = formatMoney(150000, "EUR").replace(/\s/g, " ");
    expect(formatted).toContain("1");
    expect(formatted).toContain("500");
    expect(formatted).toContain("EUR");
  });
});

describe("formatPercent", () => {
  it("formats a ratio as a percentage with one decimal", () => {
    const formatted = formatPercent(0.423).replace(/\s/g, "");
    expect(formatted).toMatch(/42,3%/);
  });
});
