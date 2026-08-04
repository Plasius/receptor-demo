import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { findConflictingBooking, getCapacity } from "@/server/booking/queries";
import { findBookingBlockingSlotReduction } from "@/server/booking/queries";
import { createTestBooking, createTestClient, createTestNetwork } from "./fixtures";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("findConflictingBooking", () => {
  it("detects an overlapping booking on the same network + slot", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });

    const conflict = await findConflictingBooking(prisma, {
      networkId: network.id,
      slotIndex: 0,
      startDate: d("2026-03-10"),
      endDate: d("2026-03-20"),
    });
    expect(conflict).not.toBeNull();
  });

  it("does not conflict when ranges only touch (half-open interval)", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });

    const conflict = await findConflictingBooking(prisma, {
      networkId: network.id,
      slotIndex: 0,
      startDate: d("2026-03-15"),
      endDate: d("2026-03-20"),
    });
    expect(conflict).toBeNull();
  });

  it("does not conflict on a different slot of the same network", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });

    const conflict = await findConflictingBooking(prisma, {
      networkId: network.id,
      slotIndex: 1,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(conflict).toBeNull();
  });

  it("does not conflict on a different network for the same slot", async () => {
    const networkA = await createTestNetwork();
    const networkB = await createTestNetwork();
    const client = await createTestClient();
    await createTestBooking({
      networkId: networkA.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });

    const conflict = await findConflictingBooking(prisma, {
      networkId: networkB.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(conflict).toBeNull();
  });

  it("ignores cancelled bookings", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
      status: "cancelled",
    });

    const conflict = await findConflictingBooking(prisma, {
      networkId: network.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });
    expect(conflict).toBeNull();
  });

  it("excludes the booking's own id when editing", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const booking = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
    });

    const conflict = await findConflictingBooking(prisma, {
      networkId: network.id,
      slotIndex: 0,
      startDate: d("2026-03-01"),
      endDate: d("2026-03-15"),
      excludeBookingId: booking.id,
    });
    expect(conflict).toBeNull();
  });
});

describe("findBookingBlockingSlotReduction", () => {
  it("blocks reduction when a future booking occupies a slot that would be removed", async () => {
    const network = await createTestNetwork(6);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 4,
      startDate: d("2099-01-01"),
      endDate: d("2099-02-01"),
    });

    const blocker = await findBookingBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).not.toBeNull();
    expect(blocker?.slotIndex).toBe(4);
  });

  it("allows reduction when no booking occupies the removed slots", async () => {
    const network = await createTestNetwork(6);
    const blocker = await findBookingBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).toBeNull();
  });

  it("allows reduction when the only occupying booking is already in the past", async () => {
    const network = await createTestNetwork(6);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 5,
      startDate: d("2020-01-01"),
      endDate: d("2020-02-01"),
    });

    const blocker = await findBookingBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).toBeNull();
  });

  it("allows reduction when the only occupying booking is cancelled", async () => {
    const network = await createTestNetwork(6);
    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 5,
      startDate: d("2099-01-01"),
      endDate: d("2099-02-01"),
      status: "cancelled",
    });

    const blocker = await findBookingBlockingSlotReduction(prisma, network.id, 4);
    expect(blocker).toBeNull();
  });
});

describe("getCapacity", () => {
  it("computes occupancy across a month boundary correctly", async () => {
    const network = await createTestNetwork(6);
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

  it("returns zero occupancy with no bookings", async () => {
    const network = await createTestNetwork(6);
    const capacity = await getCapacity(network.id, 6, d("2026-05-01"), d("2026-06-01"));
    expect(capacity.bookedSlotDays).toBe(0);
    expect(capacity.occupancy).toBe(0);
  });
});
