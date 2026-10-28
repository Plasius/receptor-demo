import "server-only";
import { prisma } from "@/server/db/client";
import type { PrismaClient } from "@/generated/prisma/client";
import { daysInRange, daysBetween, overlapDays, toDateOnlyString } from "@/lib/dates";
import { poolCapacity, poolSlots, type SlotPool } from "@/lib/partner-slots";

type Db = Pick<PrismaClient, "campaign" | "campaignScreen" | "location" | "network">;

/** Campaigns that play and hold their slots: Előzetes and Visszaigazolt. Lezárva and Lemondva free them. */
import { ACTIVE_CAMPAIGN_STATUSES } from "@/lib/campaign-status";
export { ACTIVE_CAMPAIGN_STATUSES };
const ACTIVE_BOOKING = { status: { in: ACTIVE_CAMPAIGN_STATUSES } };

/**
 * Megkeresi az első képernyő-foglalást, ami blokkolná a hálózat slot-számának
 * `newSlotCount`-ra csökkentését (azaz a jelenlegi, jövőben még aktív slot-
 * indexen kívül esne). `null`, ha a csökkentés biztonságos.
 */
export async function findCampaignBlockingSlotReduction(db: Db, networkId: string, newSlotCount: number) {
  const screen = await db.campaignScreen.findFirst({
    where: {
      slotIndex: { gte: newSlotCount },
      location: { networkId },
      campaign: { ...ACTIVE_BOOKING, endDate: { gt: new Date() } },
    },
    include: { campaign: { include: { client: true } } },
    orderBy: { slotIndex: "desc" },
  });
  if (!screen) return null;
  return { slotIndex: screen.slotIndex, mediaName: screen.campaign.title, client: screen.campaign.client };
}

// ─────────────────────────────────────────────────────────────────────────
// Availability & slot assignment
// ─────────────────────────────────────────────────────────────────────────

export type ScreenAvailability = {
  locationId: string;
  /** The screen's device code (e.g. DEMO-01-1); null if no device is installed yet. */
  code: string | null;
  name: string;
  address: string | null;
  status: string;
  /** Slots free on this screen for the WHOLE range — a slot taken on even one day is not free. */
  freeSlots: number[];
  bookedSlotDays: number;
  totalSlotDays: number;
};

/** Display label of a screen: its device code, falling back to the location name. */
export function screenLabel(s: { code: string | null; name: string }): string {
  return s.code ?? s.name;
}

/** Slots a direct booking may use: all of them except the programmatic (SSP) slot. */
export function sellableSlots(slotCount: number, programmaticSlotIndex: number | null): number[] {
  return Array.from({ length: slotCount }, (_, i) => i).filter((i) => i !== programmaticSlotIndex);
}

/**
 * Per-screen availability on a network for [start, end). Screens are the
 * network's locations that are not closed; suspended ones are included (and
 * flagged by status) so an operator can see them.
 *
 * `excludeCampaignId` is the booking being edited — its own slots count as free.
 * Only Minta Média's slots are on offer (on a partner network the partner's
 * share is not ours to sell; partner campaigns use writePartnerScreens).
 */
export async function getScreenAvailability(
  db: Db,
  networkId: string,
  start: Date,
  end: Date,
  opts: { excludeCampaignId?: string } = {},
): Promise<ScreenAvailability[]> {
  const network = await db.network.findUnique({ where: { id: networkId } });
  if (!network) return [];

  const [locations, taken] = await Promise.all([
    db.location.findMany({
      where: { networkId, status: { not: "closed" } },
      include: { devices: { select: { assetId: true }, orderBy: { assetId: "asc" }, take: 1 } },
    }),
    db.campaignScreen.findMany({
      where: {
        location: { networkId },
        campaign: {
          ...ACTIVE_BOOKING,
          startDate: { lt: end },
          endDate: { gt: start },
          ...(opts.excludeCampaignId ? { id: { not: opts.excludeCampaignId } } : {}),
        },
      },
      select: { locationId: true, slotIndex: true, campaign: { select: { startDate: true, endDate: true } } },
    }),
  ]);

  const sellable = poolSlots(network, "operator");
  const days = daysBetween(start, end);

  return locations
    .map((l) => {
      const mine = taken.filter((t) => t.locationId === l.id);
      const occupied = new Set(mine.map((t) => t.slotIndex));
      return {
        locationId: l.id,
        code: l.devices[0]?.assetId ?? null,
        name: l.name,
        address: l.address,
        status: l.status,
        freeSlots: sellable.filter((i) => !occupied.has(i)),
        bookedSlotDays: mine
          .filter((t) => sellable.includes(t.slotIndex))
          .reduce((sum, t) => sum + overlapDays(t.campaign.startDate, t.campaign.endDate, start, end), 0),
        totalSlotDays: days * sellable.length,
      };
    })
    .sort((a, b) => screenLabel(a).localeCompare(screenLabel(b), "hu"));
}

export type SlotAssignment = { locationId: string; slotIndex: number };

/**
 * Picks one slot per requested screen — all or nothing. The lowest free slot
 * is used, except that a screen keeps the slot it already had (on edit) when
 * that one is still free, so editing dates doesn't reshuffle what plays where.
 */
export function assignSlots(
  availability: ScreenAvailability[],
  locationIds: string[],
  keep: Map<string, number> = new Map(),
): { ok: true; assignments: SlotAssignment[] } | { ok: false; blocked: string[] } {
  const byId = new Map(availability.map((a) => [a.locationId, a]));
  const assignments: SlotAssignment[] = [];
  const blocked: string[] = [];

  for (const locationId of new Set(locationIds)) {
    const screen = byId.get(locationId);
    if (!screen || screen.freeSlots.length === 0) {
      blocked.push(locationId);
      continue;
    }
    const kept = keep.get(locationId);
    const slotIndex = kept !== undefined && screen.freeSlots.includes(kept) ? kept : screen.freeSlots[0];
    assignments.push({ locationId, slotIndex });
  }

  return blocked.length > 0 ? { ok: false, blocked } : { ok: true, assignments };
}

/**
 * Assigns slots for a booking and replaces its BookingScreen rows. Throws (so
 * the surrounding transaction rolls back) naming every screen that has no
 * slot free for the whole period.
 *
 * A closed or cancelled campaign isn't checked for conflicts — it plays
 * nowhere — but still records which screens it was for.
 */
export async function writeCampaignScreens(
  db: Db,
  campaign: { id: string; networkId: string; startDate: Date; endDate: Date; status: string },
  locationIds: string[],
): Promise<SlotAssignment[]> {
  if (locationIds.length === 0) throw new Error("Válasszon legalább egy képernyőt.");

  const existing = await db.campaignScreen.findMany({ where: { campaignId: campaign.id } });
  const keep = new Map(existing.map((s) => [s.locationId, s.slotIndex]));

  const availability = await getScreenAvailability(db, campaign.networkId, campaign.startDate, campaign.endDate, {
    excludeCampaignId: campaign.id,
  });

  let assignments: SlotAssignment[];
  if (!ACTIVE_CAMPAIGN_STATUSES.includes(campaign.status)) {
    const byId = new Map(availability.map((a) => [a.locationId, a]));
    assignments = [...new Set(locationIds)]
      .filter((id) => byId.has(id) || keep.has(id))
      .map((id) => ({ locationId: id, slotIndex: keep.get(id) ?? 0 }));
  } else {
    const result = assignSlots(availability, locationIds, keep);
    if (!result.ok) {
      const labels = result.blocked.map((id) => {
        const a = availability.find((x) => x.locationId === id);
        return a ? screenLabel(a) : "ismeretlen képernyő";
      });
      throw new Error(`Nincs szabad slot a teljes időszakra: ${labels.join(", ")}.`);
    }
    assignments = result.assignments;
  }

  await db.campaignScreen.deleteMany({ where: { campaignId: campaign.id } });
  for (const a of assignments) {
    await db.campaignScreen.create({ data: { campaignId: campaign.id, ...a } });
  }
  return assignments;
}

// ─────────────────────────────────────────────────────────────────────────
// Partner capacity
// ─────────────────────────────────────────────────────────────────────────

/** Campaigns of one partner pool: central (no store owner) or store (owned by a store login). */
function poolFilter(pool: Exclude<SlotPool, "operator">) {
  return pool === "store" ? { partnerOwnerId: { not: null } } : { partnerId: { not: null }, partnerOwnerId: null };
}

export type PartnerUsage = {
  locationId: string;
  capacity: number;
  /** The most campaigns of the pool running on any single day of the range. */
  peak: number;
};

/**
 * How full a partner pool is on each screen over [start, end): the busiest
 * day counts, so "1/2" means one more fits on EVERY day of the range.
 */
export async function getPartnerUsage(
  db: Db,
  network: { slotCount: number; programmaticSlotIndex: number | null; centralCapacity: number; storeCapacity: number },
  locationIds: string[],
  pool: Exclude<SlotPool, "operator">,
  start: Date,
  end: Date,
  excludeCampaignId?: string,
): Promise<PartnerUsage[]> {
  const capacity = poolCapacity(network, pool);
  const rows = await db.campaignScreen.findMany({
    where: {
      locationId: { in: locationIds },
      campaign: {
        ...ACTIVE_BOOKING,
        ...poolFilter(pool),
        startDate: { lt: end },
        endDate: { gt: start },
        ...(excludeCampaignId ? { id: { not: excludeCampaignId } } : {}),
      },
    },
    select: { locationId: true, campaign: { select: { startDate: true, endDate: true } } },
  });
  const days = daysInRange(start, end);
  return locationIds.map((locationId) => {
    const mine = rows.filter((r) => r.locationId === locationId);
    const peak = days.reduce(
      (max, day) => Math.max(max, mine.filter((r) => r.campaign.startDate <= day && day < r.campaign.endDate).length),
      0,
    );
    return { locationId, capacity, peak };
  });
}

/**
 * Puts a partner campaign on its screens — all or nothing. Refused (throws,
 * naming the screens) if on any day of its range a screen already runs as many
 * of that pool's campaigns as the pool allows. The slot index it is given is
 * only a playout label: one of the pool's indexes free for the whole range if
 * there is one; if not, the playlist re-places a clash on the day it happens.
 */
export async function writePartnerScreens(
  db: Db,
  campaign: { id: string; networkId: string; startDate: Date; endDate: Date },
  locationIds: string[],
  pool: Exclude<SlotPool, "operator">,
): Promise<SlotAssignment[]> {
  const ids = [...new Set(locationIds)];
  if (ids.length === 0) throw new Error("Válasszon legalább egy képernyőt.");
  const network = await db.network.findUniqueOrThrow({ where: { id: campaign.networkId } });
  const slots = poolSlots(network, pool);
  if (slots.length === 0) throw new Error("Nincs szabad hely: ezen a hálózaton nincs ilyen kapacitás.");

  const usage = await getPartnerUsage(db, network, ids, pool, campaign.startDate, campaign.endDate, campaign.id);
  const full = usage.filter((u) => u.peak >= u.capacity).map((u) => u.locationId);
  if (full.length > 0) {
    const rows = await db.location.findMany({
      where: { id: { in: full } },
      include: { devices: { select: { assetId: true }, take: 1 } },
    });
    throw new Error(`Nincs szabad hely a teljes időszakra: ${rows.map((r) => screenLabel({ code: r.devices[0]?.assetId ?? null, name: r.name })).join(", ")}.`);
  }

  const held = await db.campaignScreen.findMany({
    where: {
      locationId: { in: ids },
      campaign: {
        ...ACTIVE_BOOKING,
        ...poolFilter(pool),
        startDate: { lt: campaign.endDate },
        endDate: { gt: campaign.startDate },
        id: { not: campaign.id },
      },
    },
    select: { locationId: true, slotIndex: true },
  });
  const assignments = ids.map((locationId) => {
    const taken = new Set(held.filter((h) => h.locationId === locationId).map((h) => h.slotIndex));
    return { locationId, slotIndex: slots.find((i) => !taken.has(i)) ?? slots[0] };
  });

  await db.campaignScreen.deleteMany({ where: { campaignId: campaign.id } });
  for (const a of assignments) await db.campaignScreen.create({ data: { campaignId: campaign.id, ...a } });
  return assignments;
}

// ─────────────────────────────────────────────────────────────────────────
// Calendars
// ─────────────────────────────────────────────────────────────────────────

export type CalendarSlotEntry = {
  campaignId: string;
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
  agencyFeeMinor: number;
  notes: string | null;
  /** Every screen of the booking, so the edit form can show the full selection. */
  locationIds: string[];
};

export type CalendarDay = {
  date: Date;
  slots: (CalendarSlotEntry | null)[];
};

/** One screen's month: per day, per slot, the booking that screen plays (or null). */
export async function getScreenMonthCalendar(
  locationId: string,
  monthStart: Date,
  monthEndExclusive: Date,
  slotCount: number,
): Promise<CalendarDay[]> {
  const screens = await prisma.campaignScreen.findMany({
    where: {
      locationId,
      campaign: { ...ACTIVE_BOOKING, startDate: { lt: monthEndExclusive }, endDate: { gt: monthStart } },
    },
    include: {
      campaign: {
        include: {
          client: true,
          media: { orderBy: { position: "asc" }, select: { mediaAssetId: true } },
          screens: { select: { locationId: true } },
        },
      },
    },
  });

  return daysInRange(monthStart, monthEndExclusive).map((date) => {
    const slots: (CalendarSlotEntry | null)[] = Array.from({ length: slotCount }, () => null);
    for (const s of screens) {
      const b = s.campaign;
      if (b.startDate <= date && date < b.endDate && s.slotIndex < slotCount) {
        slots[s.slotIndex] = {
          campaignId: b.id,
          clientId: b.clientId,
          clientName: b.client.name,
          mediaName: b.title,
          mediaAssetId: b.mediaAssetId,
          mediaSequence: b.media.map((bm) => bm.mediaAssetId),
          mediaRotationLoops: b.mediaRotationLoops,
          status: b.status,
          startDate: toDateOnlyString(b.startDate),
          endDate: toDateOnlyString(new Date(b.endDate.getTime() - 24 * 60 * 60 * 1000)),
          priceMinor: b.priceMinor,
          agencyFeeMinor: b.agencyFeeMinor,
          notes: b.notes,
          locationIds: b.screens.map((x) => x.locationId),
        };
      }
    }
    return { date, slots };
  });
}

export type ScreenOccupancyRow = {
  locationId: string;
  /** Per day of the range: booked share of the screen's sellable slots, 0–1. */
  days: number[];
};

/**
 * Whole-network month at a glance: for every screen and every day, how full
 * it is — booked direct slots over sellable slots (the programmatic slot is
 * not sellable, so it counts in neither).
 */
export async function getScreenDayOccupancy(
  network: { id: string; slotCount: number; programmaticSlotIndex: number | null; centralCapacity: number; storeCapacity: number },
  locationIds: string[],
  rangeStart: Date,
  rangeEndExclusive: Date,
): Promise<ScreenOccupancyRow[]> {
  // Our sellable slots only: a partner's own slots are not ours to fill.
  const sellable = new Set(poolSlots(network, "operator"));
  const days = daysInRange(rangeStart, rangeEndExclusive);
  const taken = await prisma.campaignScreen.findMany({
    where: {
      locationId: { in: locationIds },
      campaign: { ...ACTIVE_BOOKING, startDate: { lt: rangeEndExclusive }, endDate: { gt: rangeStart } },
    },
    select: { locationId: true, slotIndex: true, campaign: { select: { startDate: true, endDate: true } } },
  });

  return locationIds.map((locationId) => {
    const mine = taken.filter((t) => t.locationId === locationId && sellable.has(t.slotIndex));
    return {
      locationId,
      days: days.map((date) => {
        if (sellable.size === 0) return 0;
        const slots = new Set(
          mine.filter((t) => t.campaign.startDate <= date && date < t.campaign.endDate).map((t) => t.slotIndex),
        );
        return slots.size / sellable.size;
      }),
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Capacity
// ─────────────────────────────────────────────────────────────────────────

export type CapacityResult = {
  totalSlotDays: number;
  bookedSlotDays: number;
  occupancy: number; // 0..1
};

/**
 * Kihasználtság: lefoglalt képernyő-slot-napok / összes képernyő-slot-nap egy időszakra.
 * Only Minta Média's own slots and campaigns count; a partner's slots and spots are not ours.
 */
export async function getCapacity(
  networkId: string,
  slotCount: number,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<CapacityResult> {
  const [screenCount, screens] = await Promise.all([
    prisma.location.count({ where: { networkId, status: { not: "closed" } } }),
    prisma.campaignScreen.findMany({
      where: {
        location: { networkId },
        campaign: { ...ACTIVE_BOOKING, partnerId: null, startDate: { lt: rangeEnd }, endDate: { gt: rangeStart } },
      },
      select: { campaign: { select: { startDate: true, endDate: true } } },
    }),
  ]);

  const totalSlotDays = daysBetween(rangeStart, rangeEnd) * slotCount * screenCount;
  const bookedSlotDays = screens.reduce(
    (sum, s) => sum + overlapDays(s.campaign.startDate, s.campaign.endDate, rangeStart, rangeEnd),
    0,
  );

  return {
    totalSlotDays,
    bookedSlotDays,
    occupancy: totalSlotDays > 0 ? bookedSlotDays / totalSlotDays : 0,
  };
}
