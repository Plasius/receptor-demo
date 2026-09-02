import "server-only";
import { prisma } from "@/server/db/client";
import type { PrismaClient } from "@/generated/prisma/client";
import { daysInRange, daysBetween, overlapDays, toDateOnlyString } from "@/lib/dates";

type Tx = Pick<PrismaClient, "booking">;

/**
 * Megkeresi az első foglalást, ami blokkolná a hálózat slot-számának
 * `newSlotCount`-ra csökkentését (azaz a jelenlegi, jövőben még aktív slot-
 * indexen kívül esne). `null`, ha a csökkentés biztonságos.
 */
export async function findBookingBlockingSlotReduction(
  db: Tx,
  networkId: string,
  newSlotCount: number,
) {
  return db.booking.findFirst({
    where: {
      networkId,
      slotIndex: { gte: newSlotCount },
      status: { not: "cancelled" },
      endDate: { gt: new Date() },
    },
    include: { client: true },
    orderBy: { slotIndex: "desc" },
  });
}

/**
 * A megadott (hálózat, slot, [start,end)) ütközik-e egy meglévő, nem törölt
 * foglalással. `excludeBookingId` a saját foglalás szerkesztésekor kell,
 * hogy önmagával ne ütközzön.
 */
export async function findConflictingBooking(
  db: Tx,
  params: { networkId: string; slotIndex: number; startDate: Date; endDate: Date; excludeBookingId?: string },
) {
  return db.booking.findFirst({
    where: {
      networkId: params.networkId,
      slotIndex: params.slotIndex,
      status: { not: "cancelled" },
      startDate: { lt: params.endDate },
      endDate: { gt: params.startDate },
      ...(params.excludeBookingId ? { id: { not: params.excludeBookingId } } : {}),
    },
    include: { client: true },
  });
}

export type CalendarSlotEntry = {
  bookingId: string;
  clientId: string;
  clientName: string;
  mediaName: string;
  mediaAssetId: string | null;
  /** Round-robin rotation list, in play order — empty when the slot just uses mediaAssetId. */
  mediaSequence: string[];
  mediaRotationLoops: number;
  status: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, inkluzív (a tárolt fél-nyitott endDate - 1 nap)
  priceMinor: number;
  notes: string | null;
};

export type CalendarDay = {
  date: Date;
  slots: (CalendarSlotEntry | null)[];
};

/** Egy hónap slot-naptára: naponta minden slothoz a foglalás (vagy null, ha üres). */
export async function getMonthCalendar(
  networkId: string,
  monthStart: Date,
  monthEndExclusive: Date,
  slotCount: number,
): Promise<CalendarDay[]> {
  const bookings = await prisma.booking.findMany({
    where: {
      networkId,
      status: { not: "cancelled" },
      startDate: { lt: monthEndExclusive },
      endDate: { gt: monthStart },
    },
    include: {
      client: true,
      bookingMedia: { orderBy: { position: "asc" }, select: { mediaAssetId: true } },
    },
  });

  const days = daysInRange(monthStart, monthEndExclusive);

  return days.map((date) => {
    const slots: (CalendarSlotEntry | null)[] = Array.from({ length: slotCount }, () => null);
    for (const b of bookings) {
      if (b.startDate <= date && date < b.endDate && b.slotIndex < slotCount) {
        slots[b.slotIndex] = {
          bookingId: b.id,
          clientId: b.clientId,
          clientName: b.client.name,
          mediaName: b.mediaName,
          mediaAssetId: b.mediaAssetId,
          mediaSequence: b.bookingMedia.map((bm) => bm.mediaAssetId),
          mediaRotationLoops: b.mediaRotationLoops,
          status: b.status,
          startDate: toDateOnlyString(b.startDate),
          endDate: toDateOnlyString(new Date(b.endDate.getTime() - 24 * 60 * 60 * 1000)),
          priceMinor: b.priceMinor,
          notes: b.notes,
        };
      }
    }
    return { date, slots };
  });
}

export type CapacityResult = {
  totalSlotDays: number;
  bookedSlotDays: number;
  occupancy: number; // 0..1
};

/** Kihasználtság: lefoglalt slot-napok / összes slot-nap egy időszakra. */
export async function getCapacity(
  networkId: string,
  slotCount: number,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<CapacityResult> {
  const totalDays = daysBetween(rangeStart, rangeEnd);
  const totalSlotDays = totalDays * slotCount;

  const bookings = await prisma.booking.findMany({
    where: {
      networkId,
      status: { not: "cancelled" },
      startDate: { lt: rangeEnd },
      endDate: { gt: rangeStart },
    },
    select: { startDate: true, endDate: true },
  });

  const bookedSlotDays = bookings.reduce(
    (sum, b) => sum + overlapDays(b.startDate, b.endDate, rangeStart, rangeEnd),
    0,
  );

  return {
    totalSlotDays,
    bookedSlotDays,
    occupancy: totalSlotDays > 0 ? bookedSlotDays / totalSlotDays : 0,
  };
}

/** Napi adáslista: az adott napon aktív foglalások slotonként. */
export async function getDailyBroadcastList(networkId: string, date: Date, slotCount: number) {
  const bookings = await prisma.booking.findMany({
    where: {
      networkId,
      status: { not: "cancelled" },
      startDate: { lte: date },
      endDate: { gt: date },
    },
    include: {
      client: true,
      bookingMedia: { orderBy: { position: "asc" }, select: { mediaAssetId: true } },
    },
  });

  const bySlot: (CalendarSlotEntry | null)[] = Array.from({ length: slotCount }, () => null);
  for (const b of bookings) {
    if (b.slotIndex < slotCount) {
      bySlot[b.slotIndex] = {
        bookingId: b.id,
        clientId: b.clientId,
        clientName: b.client.name,
        mediaName: b.mediaName,
        mediaAssetId: b.mediaAssetId,
        mediaSequence: b.bookingMedia.map((bm) => bm.mediaAssetId),
        mediaRotationLoops: b.mediaRotationLoops,
        status: b.status,
        startDate: toDateOnlyString(b.startDate),
        endDate: toDateOnlyString(new Date(b.endDate.getTime() - 24 * 60 * 60 * 1000)),
        priceMinor: b.priceMinor,
        notes: b.notes,
      };
    }
  }
  return bySlot;
}
