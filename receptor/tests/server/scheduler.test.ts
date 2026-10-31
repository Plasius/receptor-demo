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
  it("schedules the partner report once, and running the 04:40 job adds no more schedules", () => {
    startScheduler();
    const reports = () => schedules.filter((s) => s.expr === "0 8 * * *").length;
    expect(reports()).toBe(1);

    const total = schedules.length;
    schedules.find((s) => s.expr === "40 4 * * *")!.run();
    expect(schedules.length).toBe(total);
    expect(reports()).toBe(1);
  });
});
