import { beforeEach, describe, expect, it, vi } from "vitest";

const schedules: { expr: string; run: () => void }[] = [];
vi.mock("node-cron", () => ({
  default: { schedule: (expr: string, run: () => void) => schedules.push({ expr, run }) },
}));
vi.mock("@/server/signage/asn", () => ({ refreshAsnDatabase: async () => {} }));

const { startScheduler } = await import("@/server/jobs/scheduler");

beforeEach(() => {
  schedules.length = 0;
});

describe("scheduler", () => {
  it("running the 04:40 job adds no more schedules", () => {
    startScheduler();
    const total = schedules.length;
    expect(total).toBeGreaterThan(0);
    schedules.find((s) => s.expr === "40 4 * * *")!.run();
    expect(schedules.length).toBe(total);
  });
});
