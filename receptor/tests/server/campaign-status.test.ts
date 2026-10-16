import { describe, expect, it } from "vitest";
import { campaignPhase, isFinishedPhase } from "@/lib/campaign-status";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const c = (status: string) => ({ status, startDate: d("2026-10-20"), endDate: d("2026-11-03") });

describe("campaignPhase", () => {
  it("shows the stored status before the start date", () => {
    expect(campaignPhase(c("ordered"), d("2026-10-16"))).toBe("ordered");
    expect(campaignPhase(c("contracted"), d("2026-10-16"))).toBe("contracted");
  });

  it("is Fut on air and Archivált from the day after the last day", () => {
    expect(campaignPhase(c("ordered"), d("2026-10-20"))).toBe("running");
    expect(campaignPhase(c("contracted"), new Date("2026-11-02T23:59:00Z"))).toBe("running");
    expect(campaignPhase(c("ordered"), d("2026-11-03"))).toBe("archived");
  });

  it("Lemondva wins over the dates", () => {
    expect(campaignPhase(c("cancelled"), d("2026-10-25"))).toBe("cancelled");
    expect(isFinishedPhase("cancelled") && isFinishedPhase("archived") && !isFinishedPhase("running")).toBe(true);
  });
});
