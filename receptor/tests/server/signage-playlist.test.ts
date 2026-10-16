import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import {
  getDeviceNetwork,
  getActiveCampaignsForLocation,
  countActiveDevices,
  buildPlaylistSlots,
  hashPlaylist,
} from "@/server/signage/queries";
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

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function networkWithDevice() {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const deviceType = await createTestDeviceType();
  const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
  return { network, location, device };
}

describe("getDeviceNetwork", () => {
  it("resolves a device to its network through its location", async () => {
    const { network, device } = await networkWithDevice();
    const resolved = await getDeviceNetwork(device.id);
    expect(resolved?.id).toBe(network.id);
  });

  it("returns null for an unknown device rather than throwing", async () => {
    expect(await getDeviceNetwork("does-not-exist")).toBeNull();
  });
});

const UHD = { widthPx: 2160, heightPx: 3840 };

describe("getActiveCampaignsForLocation (half-open [startDate, endDate))", () => {
  it("includes a booking on its start date and excludes it on its end date", async () => {
    const { network, location } = await networkWithDevice();
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });

    expect(await getActiveCampaignsForLocation(location.id, d("2026-09-01"), UHD)).toHaveLength(1);
    expect(await getActiveCampaignsForLocation(location.id, d("2026-09-30"), UHD)).toHaveLength(1);
    // End date is exclusive — this is the boundary that decides whether a
    // screen is still playing a finished campaign.
    expect(await getActiveCampaignsForLocation(location.id, d("2026-10-01"), UHD)).toHaveLength(0);
    expect(await getActiveCampaignsForLocation(location.id, d("2026-08-31"), UHD)).toHaveLength(0);
  });

  it("excludes cancelled bookings", async () => {
    const { network, location } = await networkWithDevice();
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 1,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
      status: "cancelled",
    });
    expect(await getActiveCampaignsForLocation(location.id, d("2026-09-15"), UHD)).toHaveLength(0);
  });

  it("carries the bound media through to the playlist, with its content hash", async () => {
    const { network, location } = await networkWithDevice();
    const client = await createTestClient();
    const media = await createTestMediaAsset();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 2,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });
    await prisma.campaign.update({ where: { id: booking.id }, data: { mediaAssetId: media.id } });

    const bookings = await getActiveCampaignsForLocation(location.id, d("2026-09-15"), UHD);
    const slots = buildPlaylistSlots(
      { slotCount: network.slotCount, slotDurationSec: network.slotDurationSec, programmaticSlotIndex: null },
      bookings,
      d("2026-09-15"),
    );

    const slot = slots.find((s) => s.slotIndex === 2)!;
    expect(slot.kind).toBe("direct");
    expect(slot.media?.contentHash).toBe(media.contentHash);
    expect(slot.media?.url).toBe(`/api/player/media/${media.id}`);
  });
});

describe("countActiveDevices", () => {
  it("counts only active devices on the network — the expected-play multiplier", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    const inactive = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    await prisma.device.update({ where: { id: inactive.id }, data: { active: false } });

    expect(await countActiveDevices(network.id)).toBe(1);
  });
});

describe("end-to-end playlist resolution", () => {
  it("resolves a mixed loop: sold slot plus the reserved programmatic slot, unsold slots left out", async () => {
    const { network, location, device } = await networkWithDevice();
    const client = await createTestClient();
    const media = await createTestMediaAsset();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });
    await prisma.campaign.update({ where: { id: booking.id }, data: { mediaAssetId: media.id } });
    await prisma.network.update({ where: { id: network.id }, data: { programmaticSlotIndex: 5 } });

    const resolvedNetwork = await getDeviceNetwork(device.id);
    expect(resolvedNetwork).not.toBeNull();

    const loop = {
      slotCount: resolvedNetwork!.slotCount,
      slotDurationSec: resolvedNetwork!.slotDurationSec,
      programmaticSlotIndex: resolvedNetwork!.programmaticSlotIndex,
    };
    const bookings = await getActiveCampaignsForLocation(location.id, d("2026-09-15"), UHD);
    const slots = buildPlaylistSlots(loop, bookings, d("2026-09-15"));

    // Unsold slots 1–4 are left out; the programmatic reservation stays.
    expect(slots.map((s) => [s.slotIndex, s.kind, s.startOffsetSec])).toEqual([
      [0, "direct", 0],
      [5, "programmatic", 10],
    ]);

    // The hash must be reproducible from a second independent resolution,
    // otherwise players would re-download media on every poll.
    const again = buildPlaylistSlots(
      loop,
      await getActiveCampaignsForLocation(location.id, d("2026-09-15"), UHD),
      d("2026-09-15"),
    );
    expect(hashPlaylist(loop, again)).toBe(hashPlaylist(loop, slots));
  });
});

describe("per-screen playout", () => {
  it("two screens on one network play different loops according to their own bookings", async () => {
    const network = await createTestNetwork(3);
    const a = await createTestLocation(network.id, "active");
    const b = await createTestLocation(network.id, "active");
    const client = await createTestClient();
    const onlyA = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      locationIds: [a.id],
      mediaName: "csak-A",
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });
    const both = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 1,
      locationIds: [a.id, b.id],
      mediaName: "mindketto",
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });

    const onA = await getActiveCampaignsForLocation(a.id, d("2026-09-15"), UHD);
    const onB = await getActiveCampaignsForLocation(b.id, d("2026-09-15"), UHD);
    expect(onA.map((x) => [x.slotIndex, x.id]).sort()).toEqual([
      [0, onlyA.id],
      [1, both.id],
    ]);
    expect(onB.map((x) => [x.slotIndex, x.id])).toEqual([[1, both.id]]);

    const loop = { slotCount: 3, slotDurationSec: 10, programmaticSlotIndex: null };
    expect(hashPlaylist(loop, buildPlaylistSlots(loop, onA, d("2026-09-15")))).not.toBe(
      hashPlaylist(loop, buildPlaylistSlots(loop, onB, d("2026-09-15"))),
    );
  });
});
