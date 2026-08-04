import { describe, expect, it } from "vitest";
import { daysBetween, daysInRange, monthRange, overlapDays, rangesOverlap } from "@/lib/dates";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("rangesOverlap", () => {
  it("touching ranges do not overlap (half-open [start, end))", () => {
    expect(rangesOverlap(d("2026-01-01"), d("2026-01-10"), d("2026-01-10"), d("2026-01-20"))).toBe(false);
  });

  it("full overlap", () => {
    expect(rangesOverlap(d("2026-01-01"), d("2026-01-10"), d("2026-01-01"), d("2026-01-10"))).toBe(true);
  });

  it("partial overlap", () => {
    expect(rangesOverlap(d("2026-01-01"), d("2026-01-10"), d("2026-01-05"), d("2026-01-15"))).toBe(true);
  });

  it("one range fully inside the other", () => {
    expect(rangesOverlap(d("2026-01-01"), d("2026-01-31"), d("2026-01-10"), d("2026-01-15"))).toBe(true);
  });

  it("disjoint ranges do not overlap", () => {
    expect(rangesOverlap(d("2026-01-01"), d("2026-01-10"), d("2026-02-01"), d("2026-02-10"))).toBe(false);
  });
});

describe("daysBetween", () => {
  it("counts half-open interval days", () => {
    expect(daysBetween(d("2026-01-01"), d("2026-01-11"))).toBe(10);
  });

  it("is zero for an empty interval", () => {
    expect(daysBetween(d("2026-01-01"), d("2026-01-01"))).toBe(0);
  });
});

describe("overlapDays", () => {
  it("returns 0 for touching ranges", () => {
    expect(overlapDays(d("2026-01-01"), d("2026-01-10"), d("2026-01-10"), d("2026-01-20"))).toBe(0);
  });

  it("returns the intersection length in days", () => {
    expect(overlapDays(d("2026-01-01"), d("2026-01-10"), d("2026-01-05"), d("2026-01-15"))).toBe(5);
  });

  it("returns 0 for disjoint ranges", () => {
    expect(overlapDays(d("2026-01-01"), d("2026-01-10"), d("2026-02-01"), d("2026-02-10"))).toBe(0);
  });
});

describe("monthRange", () => {
  it("returns a half-open [1st, next 1st) interval", () => {
    const { start, end } = monthRange(2026, 1); // February 2026 (0-indexed)
    expect(start.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });

  it("handles a month-boundary crossing campaign's overlap correctly", () => {
    const feb = monthRange(2026, 1);
    // Campaign spans Jan 25 - Mar 5; only the Feb-internal days should count.
    const overlap = overlapDays(d("2026-01-25"), d("2026-03-05"), feb.start, feb.end);
    expect(overlap).toBe(daysBetween(feb.start, feb.end)); // all of February
  });

  it("handles December correctly (year rollover)", () => {
    const { start, end } = monthRange(2026, 11);
    expect(start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("daysInRange", () => {
  it("returns an empty array for an empty interval", () => {
    expect(daysInRange(d("2026-01-01"), d("2026-01-01"))).toEqual([]);
  });

  it("returns one entry per day, excluding the exclusive end", () => {
    const days = daysInRange(d("2026-01-01"), d("2026-01-04"));
    expect(days).toHaveLength(3);
  });
});
