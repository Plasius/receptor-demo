import { describe, expect, it } from "vitest";
import { budapestDay, budapestDayStart } from "@/lib/budapest-time";

const d = (s: string) => new Date(s);

describe("Budapest campaign days", () => {
  it("starts a day at local midnight, winter and summer", () => {
    expect(budapestDayStart(d("2026-11-01T00:00:00Z")).toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(budapestDayStart(d("2026-07-01T00:00:00Z")).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });

  it("handles the daylight-saving switch days", () => {
    expect(budapestDayStart(d("2026-10-25T00:00:00Z")).toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(budapestDayStart(d("2027-03-28T00:00:00Z")).toISOString()).toBe("2027-03-27T23:00:00.000Z");
  });

  it("maps an instant to its Budapest day", () => {
    expect(budapestDay(d("2026-10-31T23:30:00Z")).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(budapestDay(d("2026-10-31T22:30:00Z")).toISOString()).toBe("2026-10-31T00:00:00.000Z");
  });
});
