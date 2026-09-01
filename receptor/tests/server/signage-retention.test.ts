import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { rmSync, existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";
import { projectDelivery, findPurgeableMonths, getCampaignDelivery, PLAY_LOG_RETENTION_DAYS } from "@/server/signage/queries";
import { writeEvidencePack, evidencePackPath, evidencePackExists } from "@/server/signage/evidence-pack";
import { runPlayLogAggregate } from "@/server/jobs/handlers/playlog-aggregate";
import { runDeliveryRunRateCheck } from "@/server/jobs/handlers/delivery-runrate";
import { runPlayLogPurge } from "@/server/jobs/handlers/playlog-purge";
import {
  createTestNetwork,
  createTestLocation,
  createTestDeviceType,
  createTestDevice,
  createTestClient,
  createTestCampaign,
  createTestBooking,
  createTestUser,
} from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

const d = (s: string) => new Date(s.includes("T") ? s : `${s}T00:00:00.000Z`);

/** A campaign booked across a whole month on a one-screen network. */
async function monthlyCampaign(monthStart: Date, monthEnd: Date) {
  const network = await createTestNetwork(); // 6 x 10s => 60 plays/hour/slot
  const location = await createTestLocation(network.id, "active");
  const deviceType = await createTestDeviceType();
  const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
  const client = await createTestClient();
  const campaign = await createTestCampaign({ clientId: client.id, startDate: monthStart, endDate: monthEnd });
  await createTestBooking({
    networkId: network.id,
    clientId: client.id,
    campaignId: campaign.id,
    slotIndex: 0,
    startDate: monthStart,
    endDate: monthEnd,
  });
  return { network, device, campaign };
}

async function logPlays(deviceId: string, networkId: string, campaignId: string, hourStart: Date, playCount: number) {
  return prisma.playLog.create({
    data: { deviceId, networkId, campaignId, slotIndex: 0, hourStart, playCount, playedMs: playCount * 10_000 },
  });
}

describe("projectDelivery (FM-03 daily run-rate projection)", () => {
  const monthStart = d("2026-09-01");
  const monthEnd = d("2026-10-01");
  const base = { campaignId: "c1", expectedPlays: 43_200, monthStart, monthEnd };

  it("refuses to project in the first hours of the month, when noise dominates", () => {
    const result = projectDelivery({ ...base, deliveredPlays: 5, now: d("2026-09-01T02:00:00.000Z") });
    // An alert nobody can act on is an alert people learn to ignore.
    expect(result).toBeNull();
  });

  it("projects a full-delivery campaign as on track", () => {
    // Half the month elapsed, half the plays delivered.
    const result = projectDelivery({ ...base, deliveredPlays: 21_600, now: d("2026-09-16") })!;
    expect(result.projectedPlays).toBeCloseTo(43_200, -2);
    expect(result.belowGuarantee).toBe(false);
  });

  it("flags a campaign trending below 97% well before month end", () => {
    // Half the month gone but only ~90% of the pro-rata run rate achieved.
    const result = projectDelivery({ ...base, deliveredPlays: 19_440, now: d("2026-09-16") })!;
    expect(result.projectedRatio).toBeLessThan(0.97);
    expect(result.belowGuarantee).toBe(true);
  });

  it("returns null when nothing was expected — not running is not under-delivering", () => {
    expect(projectDelivery({ ...base, expectedPlays: 0, deliveredPlays: 0, now: d("2026-09-16") })).toBeNull();
  });
});

describe("runPlayLogAggregate", () => {
  it("persists a monthly rollup per campaign and network", async () => {
    const now = new Date();
    const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
    const { network, device, campaign } = await monthlyCampaign(start, end);

    const hour = new Date(start.getTime() + 3600_000);
    await logPlays(device.id, network.id, campaign.id, hour, 1000);

    await runPlayLogAggregate();

    const agg = await prisma.campaignPlayAggregate.findUniqueOrThrow({
      where: {
        campaignId_periodStart_networkId: { campaignId: campaign.id, periodStart: start, networkId: network.id },
      },
    });
    expect(agg.playCount).toBe(1000);
    expect(agg.expectedPlayCount).toBeGreaterThan(0);
    expect(agg.deviceCount).toBe(1);
    expect(agg.deliveryRatio).toBeCloseTo(1000 / agg.expectedPlayCount, 6);
  });

  it("is idempotent — a second run updates in place rather than duplicating", async () => {
    const now = new Date();
    const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
    const { network, device, campaign } = await monthlyCampaign(start, end);
    await logPlays(device.id, network.id, campaign.id, new Date(start.getTime() + 3600_000), 500);

    await runPlayLogAggregate();
    await runPlayLogAggregate();

    const rows = await prisma.campaignPlayAggregate.findMany({ where: { campaignId: campaign.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].playCount).toBe(500);
  });

  it("records a campaign that delivered nothing — the case the guarantee exists to catch", async () => {
    const now = new Date();
    const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
    const { campaign } = await monthlyCampaign(start, end);

    await runPlayLogAggregate();

    const rows = await prisma.campaignPlayAggregate.findMany({ where: { campaignId: campaign.id, periodStart: start } });
    expect(rows).toHaveLength(1);
    expect(rows[0].playCount).toBe(0);
    expect(rows[0].expectedPlayCount).toBeGreaterThan(0);
    expect(rows[0].deliveryRatio).toBe(0);
  });
});

describe("runDeliveryRunRateCheck", () => {
  // `now` is injected rather than read from the clock, so these assertions run
  // identically on every day of the month. Reading the real clock made the test
  // skip its own assertion on day one, which is exactly when it mattered least
  // to pass and most to be honest about.
  it("raises a Deadline for a campaign trending below the guarantee", async () => {
    await createTestUser("admin");
    const { start, end } = monthRange(2026, 8); // September 2026
    const midMonth = d("2026-09-16");
    const { network, device, campaign } = await monthlyCampaign(start, end);

    // Half the month gone, essentially nothing delivered.
    await logPlays(device.id, network.id, campaign.id, new Date(start.getTime() + 3600_000), 1);
    await runDeliveryRunRateCheck(midMonth);

    const raised = await prisma.deadline.findUniqueOrThrow({
      where: {
        entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "delivery_shortfall" },
      },
    });
    expect(raised.resolvedAt).toBeNull();
    expect(raised.escalationTier).toBe(3);
    expect(raised.notes).toContain("%");
    expect(raised.dueAt.toISOString()).toBe(end.toISOString());
  });

  it("closes the alert once delivery recovers, instead of leaving it stale", async () => {
    await createTestUser("admin");
    const { start, end } = monthRange(2026, 8);
    const midMonth = d("2026-09-16");
    const { network, device, campaign } = await monthlyCampaign(start, end);

    await logPlays(device.id, network.id, campaign.id, new Date(start.getTime() + 3600_000), 1);
    await runDeliveryRunRateCheck(midMonth);

    await prisma.playLog.updateMany({ where: { campaignId: campaign.id }, data: { playCount: 10_000_000 } });
    await runDeliveryRunRateCheck(midMonth);

    const resolved = await prisma.deadline.findUniqueOrThrow({
      where: {
        entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "delivery_shortfall" },
      },
    });
    expect(resolved.resolvedAt).not.toBeNull();
    expect(resolved.outcome).toContain("Helyreállt");
  });

  it("does not alert on day one, when the projection would be noise", async () => {
    await createTestUser("admin");
    const { start, end } = monthRange(2026, 8);
    const { network, device, campaign } = await monthlyCampaign(start, end);
    await logPlays(device.id, network.id, campaign.id, new Date(start.getTime() + 3600_000), 1);

    await runDeliveryRunRateCheck(d("2026-09-01T06:00:00.000Z"));

    const alert = await prisma.deadline.findUnique({
      where: {
        entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "delivery_shortfall" },
      },
    });
    expect(alert).toBeNull();
  });
});

describe("evidence pack", () => {
  const period = d("2026-03-01");

  beforeEach(() => {
    rmSync(evidencePackPath(period), { force: true });
  });

  it("freezes the month's hourly detail into a gzipped, content-hashed file", async () => {
    const { start, end } = monthRange(2026, 2);
    const { network, device, campaign } = await monthlyCampaign(start, end);
    await logPlays(device.id, network.id, campaign.id, d("2026-03-15"), 42);

    const result = await writeEvidencePack(start);
    expect(existsSync(result.path)).toBe(true);
    expect(result.hourRowCount).toBeGreaterThan(0);

    const parsed = JSON.parse(gunzipSync(readFileSync(result.path)).toString("utf-8"));
    expect(parsed.period).toBe("2026-03");
    expect(parsed.plays.some((p: { playCount: number }) => p.playCount === 42)).toBe(true);

    // The stored hash must be recomputable from the file's own payload, so a
    // client can verify the export they were sent.
    const { contentHash, ...body } = parsed;
    const recomputed = `sha256:${createHash("sha256").update(JSON.stringify(body)).digest("hex")}`;
    expect(contentHash).toBe(recomputed);
  });
});

describe("findPurgeableMonths", () => {
  it("returns nothing when all logs are inside the retention window", async () => {
    const now = new Date();
    const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
    const { network, device, campaign } = await monthlyCampaign(start, end);
    await logPlays(device.id, network.id, campaign.id, new Date(start.getTime() + 3600_000), 10);

    const months = await findPurgeableMonths(now);
    expect(months.every((m) => m < start)).toBe(true);
  });

  it("does not offer the cutoff's own month, which still holds in-window rows", async () => {
    const now = d("2026-09-15");
    const cutoff = new Date(now.getTime() - PLAY_LOG_RETENTION_DAYS * 24 * 3600_000);
    const cutoffMonth = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth(), 1));
    const months = await findPurgeableMonths(now);
    expect(months.some((m) => m.getTime() === cutoffMonth.getTime())).toBe(false);
  });
});

describe("runPlayLogPurge — safety invariant", () => {
  /** A closed month far outside the retention window. */
  const period = monthRange(2026, 0); // January 2026

  beforeEach(async () => {
    rmSync(evidencePackPath(period.start), { force: true });
    await prisma.playLog.deleteMany({ where: { hourStart: { gte: period.start, lt: period.end } } });
    await prisma.campaignPlayAggregate.deleteMany({ where: { periodStart: period.start } });
  });

  it("refuses to purge a month that has no aggregate — the only record would be lost", async () => {
    const { network, device, campaign } = await monthlyCampaign(period.start, period.end);
    await logPlays(device.id, network.id, campaign.id, d("2026-01-10"), 100);

    await runPlayLogPurge();

    const remaining = await prisma.playLog.count({ where: { hourStart: { gte: period.start, lt: period.end } } });
    expect(remaining).toBe(1);
  });

  it("purges once both the aggregate and the evidence pack exist", async () => {
    const { network, device, campaign } = await monthlyCampaign(period.start, period.end);
    await logPlays(device.id, network.id, campaign.id, d("2026-01-10"), 100);

    await prisma.campaignPlayAggregate.create({
      data: {
        campaignId: campaign.id,
        periodStart: period.start,
        networkId: network.id,
        expectedPlayCount: 43_200,
        playCount: 100,
        playedMs: 1_000_000,
        deliveryRatio: 100 / 43_200,
        deviceCount: 1,
      },
    });

    await runPlayLogPurge();

    expect(await prisma.playLog.count({ where: { hourStart: { gte: period.start, lt: period.end } } })).toBe(0);
    // The purge writes the pack itself as a last resort if it is missing, so
    // raw data is never destroyed without a frozen copy.
    expect(evidencePackExists(period.start)).toBe(true);
  });

  it("leaves the aggregate behind — it is the permanent evidence", async () => {
    const { network, device, campaign } = await monthlyCampaign(period.start, period.end);
    await logPlays(device.id, network.id, campaign.id, d("2026-01-10"), 100);
    await prisma.campaignPlayAggregate.create({
      data: {
        campaignId: campaign.id,
        periodStart: period.start,
        networkId: network.id,
        expectedPlayCount: 43_200,
        playCount: 100,
        playedMs: 1_000_000,
        deliveryRatio: 100 / 43_200,
        deviceCount: 1,
      },
    });

    await runPlayLogPurge();

    const agg = await prisma.campaignPlayAggregate.findMany({ where: { periodStart: period.start } });
    expect(agg).toHaveLength(1);
    expect(agg[0].playCount).toBe(100);
  });

  it("still reports delivery for a purged month, from the persisted rollup", async () => {
    const { network, device, campaign } = await monthlyCampaign(period.start, period.end);
    await logPlays(device.id, network.id, campaign.id, d("2026-01-10"), 41_000);
    await prisma.campaignPlayAggregate.create({
      data: {
        campaignId: campaign.id,
        periodStart: period.start,
        networkId: network.id,
        expectedPlayCount: 43_200,
        playCount: 41_000,
        playedMs: 410_000_000,
        deliveryRatio: 41_000 / 43_200,
        deviceCount: 1,
      },
    });

    await runPlayLogPurge();
    expect(await prisma.playLog.count({ where: { hourStart: { gte: period.start, lt: period.end } } })).toBe(0);

    // Raw rows are gone, yet the campaign view must still answer for the month.
    const delivery = await getCampaignDelivery(period.start, period.end, new Date());
    const row = delivery.get(campaign.id)!;
    expect(row.deliveredPlays).toBe(41_000);
    expect(row.belowGuarantee).toBe(true);
  });
});

describe("projectDelivery input hardening", () => {
  it("returns null for an unusable clock rather than emitting NaN", () => {
    // NaN would compare false against the 97% threshold and silently suppress
    // a genuine shortfall — the failure mode this guard exists to prevent.
    const result = projectDelivery({
      campaignId: "c1",
      deliveredPlays: 100,
      expectedPlays: 43_200,
      monthStart: d("2026-09-01"),
      monthEnd: d("2026-10-01"),
      now: new Date("not-a-date"),
    });
    expect(result).toBeNull();
  });
});
