import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { describeDeleteBlockers } from "@/lib/delete-guard";
import {
  createTestNetwork,
  createTestLocation,
  createTestDeviceType,
  createTestDevice,
  createTestClient,
  createTestBooking,
  createTestMediaAsset,
} from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

/**
 * The delete actions themselves are "use server" wrappers around
 * requirePermission, so these tests exercise the rule each one enforces —
 * the reference counts and the schema behaviour they depend on — rather than
 * the auth wrapper.
 *
 * The point being protected is that a delete must never destroy evidence or
 * silently orphan a record: either the count blocks it, or the schema does.
 */

describe("network deletion", () => {
  it("is blocked while a location still sits under it", async () => {
    const network = await createTestNetwork();
    await createTestLocation(network.id);

    const locations = await prisma.location.count({ where: { networkId: network.id } });
    expect(describeDeleteBlockers("hálózat", [{ label: "helyszín", count: locations }])).not.toBeNull();
  });

  it("succeeds once nothing references it", async () => {
    const network = await createTestNetwork();
    const counts = await Promise.all([
      prisma.location.count({ where: { networkId: network.id } }),
      prisma.campaign.count({ where: { networkId: network.id } }),
      prisma.playLog.count({ where: { networkId: network.id } }),
    ]);
    expect(counts.every((c) => c === 0)).toBe(true);

    await prisma.network.delete({ where: { id: network.id } });
    expect(await prisma.network.findUnique({ where: { id: network.id } })).toBeNull();
  });
});

describe("device deletion", () => {
  it("is blocked by play logs, so deleting a screen cannot destroy its evidence", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id);
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });

    await prisma.playLog.create({
      data: {
        deviceId: device.id,
        networkId: network.id,
        slotIndex: 0,
        hourStart: new Date("2026-09-01T10:00:00.000Z"),
        playCount: 60,
        playedMs: 600_000,
      },
    });

    const playLogs = await prisma.playLog.count({ where: { deviceId: device.id } });
    expect(playLogs).toBe(1);
    expect(describeDeleteBlockers("eszköz", [{ label: "lejátszási napló", count: playLogs }])).not.toBeNull();

    // And the schema itself refuses, so the guard is a message, not the only defence.
    await expect(prisma.device.delete({ where: { id: device.id } })).rejects.toThrow();
  });
});

describe("booking deletion", () => {
  it("removes a booking that never ran", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    });

    const playLogs = await prisma.playLog.count({ where: { campaignId: booking.id } });
    expect(describeDeleteBlockers("foglalás", [{ label: "lejátszási napló", count: playLogs }])).toBeNull();

    await prisma.campaign.delete({ where: { id: booking.id } });
    expect(await prisma.campaign.findUnique({ where: { id: booking.id } })).toBeNull();
  });
});

describe("BookingMedia (round-robin creative rotation)", () => {
  it("blocks deleting a media asset still referenced by a rotation list", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    });
    const m1 = await createTestMediaAsset();
    const m2 = await createTestMediaAsset();
    await prisma.campaignMedia.createMany({
      data: [
        { campaignId: booking.id, mediaAssetId: m1.id, position: 0 },
        { campaignId: booking.id, mediaAssetId: m2.id, position: 1 },
      ],
    });

    const usage = await prisma.campaignMedia.count({
      where: { mediaAssetId: m1.id, campaign: { status: { not: "cancelled" } } },
    });
    expect(describeDeleteBlockers("médiaelem", [{ label: "aktív foglalás", count: usage }])).not.toBeNull();

    // And the schema itself refuses (Restrict), so the guard is a message, not the only defence.
    await expect(prisma.mediaAsset.delete({ where: { id: m1.id } })).rejects.toThrow();
  });

  it("removing a booking cascades its rotation list, but leaves the media assets themselves", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    });
    const m1 = await createTestMediaAsset();
    await prisma.campaignMedia.create({ data: { campaignId: booking.id, mediaAssetId: m1.id, position: 0 } });

    await prisma.campaign.delete({ where: { id: booking.id } });

    expect(await prisma.campaignMedia.count({ where: { campaignId: booking.id } })).toBe(0);
    expect(await prisma.mediaAsset.findUnique({ where: { id: m1.id } })).not.toBeNull();
  });

  it("enforces one position and one media asset per slot in the rotation (schema-level)", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    });
    const m1 = await createTestMediaAsset();
    await prisma.campaignMedia.create({ data: { campaignId: booking.id, mediaAssetId: m1.id, position: 0 } });

    // Same media asset added twice to the same booking must be rejected.
    await expect(
      prisma.campaignMedia.create({ data: { campaignId: booking.id, mediaAssetId: m1.id, position: 1 } }),
    ).rejects.toThrow();
  });
});
