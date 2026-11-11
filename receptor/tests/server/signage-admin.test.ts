import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import {
  computeOverlapHours,
  listPlayers,
  playerExportRows,
  rollingDeliveryEnd,
  listMediaAssets,
  getCampaignDeliveryForMonth,
  computeCampaignNetworkAggregates,
  recordDeviceBandwidth,
  getDeviceBandwidthUsage,
} from "@/server/signage/queries";
import { monthRange } from "@/lib/dates";
import {
  createTestNetwork,
  createTestLocation,
  createTestDeviceType,
  createTestDevice,
  createTestClient,
  createTestCampaign,
  createTestBooking,
  createTestMediaAsset,
} from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("computeOverlapHours", () => {
  it("counts the full month when a booking spans it", () => {
    expect(computeOverlapHours(d("2026-08-01"), d("2026-11-01"), d("2026-09-01"), d("2026-10-01"))).toBe(720);
  });

  it("counts only the overlapping part of a mid-month start", () => {
    expect(computeOverlapHours(d("2026-09-16"), d("2026-11-01"), d("2026-09-01"), d("2026-10-01"))).toBe(15 * 24);
  });

  it("is 0 for disjoint intervals, including ones that merely touch", () => {
    expect(computeOverlapHours(d("2026-10-01"), d("2026-11-01"), d("2026-09-01"), d("2026-10-01"))).toBe(0);
    expect(computeOverlapHours(d("2026-01-01"), d("2026-02-01"), d("2026-09-01"), d("2026-10-01"))).toBe(0);
  });
});

describe("recordDeviceBandwidth / getDeviceBandwidthUsage", () => {
  async function setupDevice() {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    return createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
  }

  it("accumulates same-day requests into one row instead of overwriting", async () => {
    const device = await setupDevice();
    const now = d("2026-09-08");
    await recordDeviceBandwidth(device.id, 1_000_000, now);
    await recordDeviceBandwidth(device.id, 2_000_000, now);

    const usage = await getDeviceBandwidthUsage(now);
    expect(usage.get(device.id)?.last7DaysBytes).toBe(3_000_000);
  });

  it("excludes days outside the 7-day window but includes them in 30", async () => {
    const device = await setupDevice();
    const now = d("2026-09-08");
    await recordDeviceBandwidth(device.id, 500_000, new Date(now.getTime() - 10 * 86_400_000));
    await recordDeviceBandwidth(device.id, 700_000, new Date(now.getTime() - 2 * 86_400_000));

    const usage = await getDeviceBandwidthUsage(now);
    expect(usage.get(device.id)?.last7DaysBytes).toBe(700_000);
    expect(usage.get(device.id)?.last30DaysBytes).toBe(1_200_000);
  });

  it("ignores non-positive byte counts", async () => {
    const device = await setupDevice();
    await recordDeviceBandwidth(device.id, 0, d("2026-09-08"));
    const usage = await getDeviceBandwidthUsage(d("2026-09-08"));
    expect(usage.has(device.id)).toBe(false);
  });
});

describe("listPlayers", () => {
  it("leaves a screen marked stolen out of the fleet and the Excel export", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const kept = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    const stolen = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    await prisma.device.update({ where: { id: stolen.id }, data: { theftReportedAt: new Date() } });

    const ids = (await listPlayers()).map((p) => p.id);
    expect(ids).toContain(kept.id);
    expect(ids).not.toContain(stolen.id);
    const exported = (await playerExportRows()).map((r) => r[1]);
    expect(exported).toContain(kept.assetId);
    expect(exported).not.toContain(stolen.assetId);
  });

  it("derives status and flags a device running a stale playlist", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });

    await prisma.device.update({
      where: { id: device.id },
      data: {
        registeredAt: new Date(),
        lastSeenAt: new Date(),
        lastPlaylistVersion: "sha256:something-old",
        lastClockOffsetSec: 300,
      },
    });

    const row = (await listPlayers()).find((p) => p.id === device.id)!;
    expect(row.status).toBe("online");
    // Reported version differs from the resolved one, so booked content is not live.
    expect(row.playlistUpToDate).toBe(false);
    expect(row.clockDriftWarning).toBe(true);
  });

  it("reports playlistUpToDate as null before a device has reported anything", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });

    const row = (await listPlayers()).find((p) => p.id === device.id)!;
    expect(row.status).toBe("unregistered");
    expect(row.playlistUpToDate).toBeNull();
  });
});

describe("listMediaAssets", () => {
  it("reports where a creative is used so it is not deleted out from under a live loop", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const media = await createTestMediaAsset();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-09-01"),
      endDate: d("2099-10-01"), // still running: an ended (archived) campaign no longer counts
    });
    await prisma.campaign.update({ where: { id: booking.id }, data: { mediaAssetId: media.id } });

    const row = (await listMediaAssets()).find((a) => a.id === media.id)!;
    expect(row.usedBy).toHaveLength(1);
    expect(row.usedBy[0].bookingId).toBe(booking.id);
  });

  it("calls a creative rotating only when its campaign has two or more creatives", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const live = { startDate: d("2026-01-01"), endDate: d("2099-01-01") };
    const [solo, a, b] = [await createTestMediaAsset(), await createTestMediaAsset(), await createTestMediaAsset()];
    const one = await createTestBooking({ networkId: network.id, clientId: client.id, slotIndex: 0, ...live });
    const two = await createTestBooking({ networkId: network.id, clientId: client.id, slotIndex: 1, ...live });
    await prisma.campaignMedia.create({ data: { campaignId: one.id, mediaAssetId: solo.id, position: 0 } });
    await prisma.campaignMedia.createMany({
      data: [
        { campaignId: two.id, mediaAssetId: a.id, position: 0 },
        { campaignId: two.id, mediaAssetId: b.id, position: 1 },
      ],
    });

    const rows = await listMediaAssets();
    const usage = (m: { id: string }) => rows.find((r) => r.id === m.id)!.usedBy;
    expect(usage(solo).map((u) => u.rotation)).toEqual([false]);
    expect(usage(a).map((u) => u.rotation)).toEqual([true]);
  });

  it("archives a creative once all its campaigns are over, but not a never-used one", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const [ended, live, fresh] = [await createTestMediaAsset(), await createTestMediaAsset(), await createTestMediaAsset()];
    for (const [media, endDate] of [
      [ended, d("2026-02-01")],
      [live, d("2099-01-01")],
    ] as const) {
      const c = await createTestBooking({ networkId: network.id, clientId: client.id, slotIndex: 0, startDate: d("2026-01-01"), endDate });
      await prisma.campaign.update({ where: { id: c.id }, data: { mediaAssetId: media.id } });
    }

    const rows = await listMediaAssets();
    const archived = (m: { id: string }) => rows.find((r) => r.id === m.id)!.archived;
    expect(archived(ended)).toBe(true);
    expect(archived(live)).toBe(false);
    expect(archived(fresh)).toBe(false);
  });

  it("does not count cancelled bookings as usage", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const media = await createTestMediaAsset();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 1,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
      status: "cancelled",
    });
    await prisma.campaign.update({ where: { id: booking.id }, data: { mediaAssetId: media.id } });

    const row = (await listMediaAssets()).find((a) => a.id === media.id)!;
    expect(row.usedBy).toHaveLength(0);
  });
});

describe("getCampaignDeliveryForMonth (FM-03: 97% guarantee)", () => {
  /** A campaign booked for the whole of September on a network with `devices` screens. */
  async function septemberCampaign(devices: number) {
    const network = await createTestNetwork(); // 6 x 10s => 60 plays/hour/slot
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const deviceRows = [];
    for (let i = 0; i < devices; i++) {
      deviceRows.push(await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id }));
    }
    const client = await createTestClient();
    const campaign = await createTestCampaign({ clientId: client.id, startDate: d("2026-09-01"), endDate: d("2026-10-01") });
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      campaignId: campaign.id,
      slotIndex: 0,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });
    return { network, campaign, devices: deviceRows };
  }

  const september = monthRange(2026, 8);

  it("expects 43,200 plays for one slot on one screen across a 30-day month", async () => {
    const { campaign } = await septemberCampaign(1);
    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.expectedPlays).toBe(43_200);
    expect(row.deliveredPlays).toBe(0);
  });

  it("scales the expectation by the number of screens in the network", async () => {
    const { campaign } = await septemberCampaign(3);
    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.expectedPlays).toBe(129_600);
  });

  it("expects plays only from devices on the booked screens, not the whole network", async () => {
    const network = await createTestNetwork();
    const booked = await createTestLocation(network.id, "active");
    const other = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    await createTestDevice({ locationId: booked.id, deviceTypeId: deviceType.id });
    await createTestDevice({ locationId: other.id, deviceTypeId: deviceType.id });
    await createTestDevice({ locationId: other.id, deviceTypeId: deviceType.id });
    const client = await createTestClient();
    const campaign = await createTestCampaign({ clientId: client.id, startDate: d("2026-09-01"), endDate: d("2026-10-01") });
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      campaignId: campaign.id,
      slotIndex: 0,
      locationIds: [booked.id],
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });
    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.expectedPlays).toBe(43_200);
  });

  it("counts delivered plays and clears the guarantee at full delivery", async () => {
    const { campaign, network, devices } = await septemberCampaign(1);
    await prisma.playLog.create({
      data: {
        deviceId: devices[0].id,
        networkId: network.id,
        campaignId: campaign.id,
        slotIndex: 0,
        hourStart: d("2026-09-15"),
        playCount: 43_200,
        playedMs: 432_000_000,
      },
    });

    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.deliveredPlays).toBe(43_200);
    expect(row.deliveryRatio).toBe(1);
    expect(row.belowGuarantee).toBe(false);
  });

  it("never counts failed plays (errorCount) as delivered — a black screen is not delivery", async () => {
    const { campaign, network, devices } = await septemberCampaign(1);
    await prisma.playLog.create({
      data: {
        deviceId: devices[0].id,
        networkId: network.id,
        campaignId: campaign.id,
        slotIndex: 0,
        hourStart: d("2026-09-15"),
        playCount: 43_200,
        playedMs: 432_000_000,
        errorCount: 3_000, // e.g. a stuck decoder: the slot ran, nothing was on screen
      },
    });

    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.deliveredPlays).toBe(40_200);
    expect(row.belowGuarantee).toBe(true);
    const [agg] = (await computeCampaignNetworkAggregates(september.start, september.end)).filter(
      (a) => a.campaignId === campaign.id,
    );
    expect(agg.playCount).toBe(40_200);
    expect(agg.playedMs).toBe(402_000_000);
  });

  it("flags a shortfall below 97% — the threshold that triggers pro-rata fee loss", async () => {
    const { campaign, network, devices } = await septemberCampaign(1);
    await prisma.playLog.create({
      data: {
        deviceId: devices[0].id,
        networkId: network.id,
        campaignId: campaign.id,
        slotIndex: 0,
        hourStart: d("2026-09-15"),
        playCount: 41_000, // ~94.9%
        playedMs: 410_000_000,
      },
    });

    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.deliveryRatio).toBeLessThan(0.97);
    expect(row.belowGuarantee).toBe(true);
  });

  it("does not count plays from a different month", async () => {
    const { campaign, network, devices } = await septemberCampaign(1);
    await prisma.playLog.create({
      data: {
        deviceId: devices[0].id,
        networkId: network.id,
        campaignId: campaign.id,
        slotIndex: 0,
        hourStart: d("2026-08-15"),
        playCount: 43_200,
        playedMs: 432_000_000,
      },
    });

    const row = (await getCampaignDeliveryForMonth(september.start, september.end)).get(campaign.id)!;
    expect(row.deliveredPlays).toBe(0);
  });
});

describe("rolling dashboard plays", () => {
  const nov = monthRange(2026, 10);
  it("counts up to the start of the previous hour", () => {
    expect(rollingDeliveryEnd(new Date("2026-11-04T13:42:00Z"), nov.start, nov.end).toISOString()).toBe(
      "2026-11-04T12:00:00.000Z",
    );
  });
  it("never starts before the month or runs past it", () => {
    expect(rollingDeliveryEnd(new Date("2026-11-01T00:20:00Z"), nov.start, nov.end)).toEqual(nov.start);
    expect(rollingDeliveryEnd(new Date("2026-12-05T10:00:00Z"), nov.start, nov.end)).toEqual(nov.end);
  });
});
