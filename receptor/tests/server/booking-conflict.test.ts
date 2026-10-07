import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import {
  assignSlots,
  findCampaignBlockingSlotReduction,
  getCapacity,
  getScreenAvailability,
  writeCampaignScreens,
  type ScreenAvailability,
} from "@/server/booking/queries";
import {
  createTestBooking,
  createTestClient,
  createTestDevice,
  createTestDeviceType,
  createTestLocation,
  createTestNetwork,
} from "./fixtures";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

afterAll(async () => {
  await prisma.$disconnect();
});

const freeSlotsOf = async (networkId: string, locationId: string, start: string, end: string, excludeCampaignId?: string) =>
  (await getScreenAvailability(prisma, networkId, d(start), d(end), { excludeCampaignId })).find(
    (a) => a.locationId === locationId,
  )?.freeSlots;

describe("getScreenAvailability (per-screen conflicts)", () => {
  it("an overlapping booking on the same screen + slot takes the slot", async () => {
    const network = await createTestNetwork(3);
    const screen = await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(await freeSlotsOf(network.id, screen.id, "2026-03-10", "2026-03-20")).toEqual([1, 2]);
  });

  it("ranges that only touch don't conflict (half-open interval)", async () => {
    const network = await createTestNetwork(3);
    const screen = await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(await freeSlotsOf(network.id, screen.id, "2026-03-15", "2026-03-20")).toEqual([0, 1, 2]);
  });

  it("the same slot on another screen of the network is still free", async () => {
    const network = await createTestNetwork(3);
    const booked = await createTestLocation(network.id);
    const other = await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      locationIds: [booked.id],
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(await freeSlotsOf(network.id, booked.id, "2026-03-01", "2026-03-15")).toEqual([1, 2]);
    expect(await freeSlotsOf(network.id, other.id, "2026-03-01", "2026-03-15")).toEqual([0, 1, 2]);
  });

  it("a slot taken on only part of the range is not free for the whole period", async () => {
    const network = await createTestNetwork(2);
    await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 1,
      startDate: d("2026-03-28"),
      endDate: d("2026-03-29"),
    });
    const [a] = await getScreenAvailability(prisma, network.id, d("2026-03-01"), d("2026-04-01"));
    expect(a.freeSlots).toEqual([0]);
    expect(a.bookedSlotDays).toBe(1);
    expect(a.totalSlotDays).toBe(31 * 2);
  });

  it("ignores cancelled bookings and the booking being edited", async () => {
    const network = await createTestNetwork(2);
    const screen = await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
      status: "cancelled",
    });
    const own = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 1,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(await freeSlotsOf(network.id, screen.id, "2026-03-01", "2026-03-15")).toEqual([0]);
    expect(await freeSlotsOf(network.id, screen.id, "2026-03-01", "2026-03-15", own.id)).toEqual([0, 1]);
  });

  it("never offers the programmatic slot, and skips closed screens", async () => {
    const network = await createTestNetwork(3);
    await prisma.network.update({ where: { id: network.id }, data: { programmaticSlotIndex: 0 } });
    const screen = await createTestLocation(network.id);
    await createTestLocation(network.id, "closed");
    const all = await getScreenAvailability(prisma, network.id, d("2026-03-01"), d("2026-03-02"));
    expect(all.map((a) => a.locationId)).toEqual([screen.id]);
    expect(all[0].freeSlots).toEqual([1, 2]);
  });
});

describe("assignSlots", () => {
  const screen = (locationId: string, freeSlots: number[]): ScreenAvailability => ({
    locationId,
    code: locationId,
    name: locationId,
    address: null,
    status: "active",
    freeSlots,
    bookedSlotDays: 0,
    totalSlotDays: 0,
  });

  it("takes the lowest free slot per screen — positions may differ between screens", () => {
    const result = assignSlots([screen("A", [0, 1]), screen("B", [2, 3])], ["A", "B"]);
    expect(result).toEqual({
      ok: true,
      assignments: [
        { locationId: "A", slotIndex: 0 },
        { locationId: "B", slotIndex: 2 },
      ],
    });
  });

  it("keeps a screen's current slot on edit when it is still free", () => {
    const result = assignSlots([screen("A", [0, 1, 2])], ["A"], new Map([["A", 2]]));
    expect(result).toEqual({ ok: true, assignments: [{ locationId: "A", slotIndex: 2 }] });
  });

  it("is all or nothing, naming every blocked screen", () => {
    const result = assignSlots([screen("A", [0]), screen("B", []), screen("C", [])], ["A", "B", "C", "X"]);
    expect(result).toEqual({ ok: false, blocked: ["B", "C", "X"] });
  });
});

describe("writeCampaignScreens", () => {
  it("rejects the whole booking when one selected screen is full", async () => {
    const network = await createTestNetwork(1);
    const free = await createTestLocation(network.id);
    const full = await createTestLocation(network.id);
    const fullDevice = await createTestDevice({ locationId: full.id, deviceTypeId: (await createTestDeviceType()).id });
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      locationIds: [full.id],
      startDate: d("2026-03-01"),
      endDate: d("2026-04-01"),
    });
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      locationIds: [],
      startDate: d("2026-03-10"),
      endDate: d("2026-03-20"),
    });

    await expect(writeCampaignScreens(prisma, booking, [free.id, full.id])).rejects.toThrow(
      `Nincs szabad slot a teljes időszakra: ${fullDevice.assetId}.`,
    );
    expect(await prisma.campaignScreen.count({ where: { campaignId: booking.id } })).toBe(0);

    const assigned = await writeCampaignScreens(prisma, booking, [free.id]);
    expect(assigned).toEqual([{ locationId: free.id, slotIndex: 0 }]);
  });
});

describe("findCampaignBlockingSlotReduction", () => {
  it("blocks reduction when a future booking occupies a slot that would be removed", async () => {
    const network = await createTestNetwork(6);
    await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 4,
      startDate: d("2099-01-01"),
      endDate: d("2099-02-01"),
    });

    const blocker = await findCampaignBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).not.toBeNull();
    expect(blocker?.slotIndex).toBe(4);
  });

  it("allows reduction when no booking occupies the removed slots", async () => {
    const network = await createTestNetwork(6);
    const blocker = await findCampaignBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).toBeNull();
  });

  it("allows reduction when the only occupying booking is already in the past", async () => {
    const network = await createTestNetwork(6);
    await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 5,
      startDate: d("2020-01-01"),
      endDate: d("2020-02-01"),
    });

    const blocker = await findCampaignBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).toBeNull();
  });

  it("allows reduction when the only occupying booking is cancelled", async () => {
    const network = await createTestNetwork(6);
    await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 5,
      startDate: d("2099-01-01"),
      endDate: d("2099-02-01"),
      status: "cancelled",
    });

    const blocker = await findCampaignBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).toBeNull();
  });
});

describe("getCapacity", () => {
  it("computes occupancy across a month boundary correctly", async () => {
    const network = await createTestNetwork(6);
    await createTestLocation(network.id);
    const client = await createTestClient();
    // 10-day booking straddling Feb/Mar 2026: Feb 25 - Mar 6 (half-open).
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-02-25"),
      endDate: d("2026-03-07"),
    });

    const feb = await getCapacity(network.id, 6, d("2026-02-01"), d("2026-03-01"));
    // Feb 25,26,27,28 = 4 days booked in February.
    expect(feb.bookedSlotDays).toBe(4);
    expect(feb.totalSlotDays).toBe(28 * 6);
    expect(feb.occupancy).toBeCloseTo(4 / (28 * 6));

    const mar = await getCapacity(network.id, 6, d("2026-03-01"), d("2026-04-01"));
    // Mar 1-6 = 6 days booked in March.
    expect(mar.bookedSlotDays).toBe(6);
    expect(mar.totalSlotDays).toBe(31 * 6);
  });

  it("scales capacity with the number of screens; a one-screen booking fills only its share", async () => {
    const network = await createTestNetwork(2);
    const a = await createTestLocation(network.id);
    await createTestLocation(network.id);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      locationIds: [a.id],
      startDate: d("2026-04-01"),
      endDate: d("2026-04-11"),
    });
    const apr = await getCapacity(network.id, 2, d("2026-04-01"), d("2026-05-01"));
    expect(apr.totalSlotDays).toBe(30 * 2 * 2);
    expect(apr.bookedSlotDays).toBe(10);
  });

  it("returns zero occupancy with no bookings", async () => {
    const network = await createTestNetwork(6);
    const capacity = await getCapacity(network.id, 6, d("2026-05-01"), d("2026-06-01"));
    expect(capacity.bookedSlotDays).toBe(0);
    expect(capacity.occupancy).toBe(0);
  });
});

describe("campaign status semantics", () => {
  it("Előzetes and Visszaigazolt hold their slot; Lezárva and Lemondva free it", async () => {
    const network = await createTestNetwork(4);
    const screen = await createTestLocation(network.id);
    const client = await createTestClient();
    for (const [slotIndex, status] of [
      [0, "tentative"],
      [1, "confirmed"],
      [2, "closed"],
      [3, "cancelled"],
    ] as const) {
      await createTestBooking({
        networkId: network.id,
        clientId: client.id,
        slotIndex,
        status,
        startDate: d("2026-03-01"),
        endDate: d("2026-03-15"),
      });
    }
    expect(await freeSlotsOf(network.id, screen.id, "2026-03-01", "2026-03-15")).toEqual([2, 3]);
  });
});
