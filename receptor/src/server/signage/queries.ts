import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/server/db/client";

/**
 * Signage / CMS layer: loop maths, playlist resolution and device status.
 *
 * Everything in the first half of this file is a pure function taking plain
 * data, so it can be unit-tested without a request context — the same pattern
 * used by checkLocationActivation (server/contracts/queries.ts) and
 * checkCampaignApproval (server/campaign/queries.ts). The database-touching
 * helpers at the bottom only assemble inputs for them.
 */

/** Raw PlayLog rows are purged after this many days; aggregates are kept forever. */
export const PLAY_LOG_RETENTION_DAYS = 60;

/** Contractual delivery guarantee (Annex 1 / VALL 7.1). Below this we owe pro-rata fee loss + make-good inventory. */
export const DELIVERY_GUARANTEE_RATIO = 0.97;

/** A device is considered offline after this many missed 60s heartbeats. */
const OFFLINE_AFTER_MS = 3 * 60_000;

// ─────────────────────────────────────────────────────────────────────────
// Loop maths
// ─────────────────────────────────────────────────────────────────────────

/**
 * How many times a single slot plays per hour on one device.
 *
 * Deliberately computed rather than the literal 60 quoted in FM-03: 60 only
 * holds for a 60-second loop. A 6x15s network loops every 90s and therefore
 * plays each slot 40 times an hour. Hardcoding 60 would regress REQ-M13-02,
 * which requires networks not to inherit Demobox's loop structure.
 *
 * May be fractional when the loop does not divide an hour evenly; callers
 * round only at the final expected-count step to avoid compounding error.
 */
export function computePlaysPerHourPerSlot(slotCount: number, slotDurationSec: number): number {
  const loopDurationSec = slotCount * slotDurationSec;
  if (loopDurationSec <= 0) return 0;
  return 3600 / loopDurationSec;
}

/**
 * Plays a booking is contractually expected to deliver over a period.
 * Screens run 24/7, which is what makes FM-03's 43,200 plays/month figure
 * (60 x 24 x 30) the reference point.
 */
export function computeExpectedPlayCount(params: {
  playsPerHourPerSlot: number;
  hours: number;
  deviceCount: number;
}): number {
  const { playsPerHourPerSlot, hours, deviceCount } = params;
  if (playsPerHourPerSlot <= 0 || hours <= 0 || deviceCount <= 0) return 0;
  return Math.round(playsPerHourPerSlot * hours * deviceCount);
}

/** playCount / expectedPlayCount, clamped so a missing expectation never yields Infinity. */
export function computeDeliveryRatio(playCount: number, expectedPlayCount: number): number {
  if (expectedPlayCount <= 0) return 0;
  return playCount / expectedPlayCount;
}

// ─────────────────────────────────────────────────────────────────────────
// Playlist resolution
// ─────────────────────────────────────────────────────────────────────────

export type PlaylistMedia = {
  id: string;
  url: string;
  contentHash: string;
  mimeType: string;
  sizeBytes: number;
  mediaType: string;
  durationSec: number;
  widthPx: number;
  heightPx: number;
};

export type PlaylistSlot = {
  slotIndex: number;
  startOffsetSec: number;
  durationSec: number;
  kind: "direct" | "programmatic" | "empty";
  bookingId: string | null;
  campaignId: string | null;
  media: PlaylistMedia | null;
};

export type NetworkLoop = {
  slotCount: number;
  slotDurationSec: number;
  programmaticSlotIndex: number | null;
};

export type PlaylistBooking = {
  id: string;
  slotIndex: number;
  campaignId: string | null;
  mediaAsset: {
    id: string;
    contentHash: string;
    mimeType: string;
    sizeBytes: number;
    mediaType: string;
    durationSec: number;
    widthPx: number;
    heightPx: number;
  } | null;
};

/**
 * Builds the ordered loop for one network from its already-filtered bookings.
 *
 * Slot kind resolution: a booking always wins. If a booking exists on the
 * network's programmatic index the slot is served as "direct" — that booking
 * is real sold revenue, and refusing to play it would be worse than the
 * reservation being violated. Preventing such a booking is the job of the
 * booking form (Phase 3), not of playout.
 */
export function buildPlaylistSlots(loop: NetworkLoop, bookings: PlaylistBooking[]): PlaylistSlot[] {
  const bySlot = new Map<number, PlaylistBooking>();
  for (const b of bookings) {
    if (b.slotIndex >= 0 && b.slotIndex < loop.slotCount) bySlot.set(b.slotIndex, b);
  }

  return Array.from({ length: loop.slotCount }, (_, slotIndex) => {
    const booking = bySlot.get(slotIndex);
    const base = {
      slotIndex,
      startOffsetSec: slotIndex * loop.slotDurationSec,
      durationSec: loop.slotDurationSec,
    };

    if (booking) {
      return {
        ...base,
        kind: "direct" as const,
        bookingId: booking.id,
        campaignId: booking.campaignId,
        media: booking.mediaAsset
          ? {
              id: booking.mediaAsset.id,
              url: `/api/player/media/${booking.mediaAsset.id}`,
              contentHash: booking.mediaAsset.contentHash,
              mimeType: booking.mediaAsset.mimeType,
              sizeBytes: booking.mediaAsset.sizeBytes,
              mediaType: booking.mediaAsset.mediaType,
              durationSec: booking.mediaAsset.durationSec,
              widthPx: booking.mediaAsset.widthPx,
              heightPx: booking.mediaAsset.heightPx,
            }
          : null,
      };
    }

    return {
      ...base,
      kind: slotIndex === loop.programmaticSlotIndex ? ("programmatic" as const) : ("empty" as const),
      bookingId: null,
      campaignId: null,
      media: null,
    };
  });
}

/**
 * Stable content hash of a resolved playlist, used by the player to detect
 * change without re-downloading media.
 *
 * Only playout-relevant fields are hashed, in a fixed field order and sorted
 * by slot index, so the value is deterministic. Timestamps are deliberately
 * excluded — including them would change the hash on every request and defeat
 * the whole point.
 */
export function hashPlaylist(loop: NetworkLoop, slots: PlaylistSlot[]): string {
  const canonical = {
    slotCount: loop.slotCount,
    slotDurationSec: loop.slotDurationSec,
    programmaticSlotIndex: loop.programmaticSlotIndex,
    slots: [...slots]
      .sort((a, b) => a.slotIndex - b.slotIndex)
      .map((s) => [s.slotIndex, s.kind, s.bookingId ?? "", s.media?.contentHash ?? "", s.durationSec]),
  };
  return `sha256:${createHash("sha256").update(JSON.stringify(canonical)).digest("hex")}`;
}

// ─────────────────────────────────────────────────────────────────────────
// Play-log validation
// ─────────────────────────────────────────────────────────────────────────

export type HourStartCheck = { ok: true } | { ok: false; reason: string };

/**
 * Guards the play-log endpoint. Late submissions are expected and fine — a
 * device offline for days replays its buffer — but only back to the retention
 * horizon, past which the month is already aggregated and exported. A
 * timestamp in the future indicates device clock drift (FM-30) rather than a
 * real play, so it is refused instead of silently skewing the evidence.
 */
export function checkHourStart(hourStart: Date, now: Date = new Date()): HourStartCheck {
  if (Number.isNaN(hourStart.getTime())) return { ok: false, reason: "invalid_timestamp" };

  const onTheHour =
    hourStart.getUTCMinutes() === 0 && hourStart.getUTCSeconds() === 0 && hourStart.getUTCMilliseconds() === 0;
  if (!onTheHour) return { ok: false, reason: "not_hour_aligned" };

  if (hourStart.getTime() > now.getTime() + 3600_000) return { ok: false, reason: "future_hour" };

  const oldestAccepted = now.getTime() - PLAY_LOG_RETENTION_DAYS * 24 * 3600_000;
  if (hourStart.getTime() < oldestAccepted) return { ok: false, reason: "older_than_retention" };

  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────
// Device status
// ─────────────────────────────────────────────────────────────────────────

export type DeviceStatus = "unregistered" | "online" | "offline";

/** Derived, never stored — storing it would need a writer on every tick and could go stale. */
export function deriveDeviceStatus(
  device: { registeredAt: Date | null; lastSeenAt: Date | null },
  now: Date = new Date(),
): DeviceStatus {
  if (!device.registeredAt) return "unregistered";
  if (!device.lastSeenAt) return "offline";
  return now.getTime() - device.lastSeenAt.getTime() < OFFLINE_AFTER_MS ? "online" : "offline";
}

// ─────────────────────────────────────────────────────────────────────────
// Database helpers
// ─────────────────────────────────────────────────────────────────────────

/** The network a device plays for, reached through its location. */
export async function getDeviceNetwork(deviceId: string) {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    include: { location: { include: { network: true } } },
  });
  return device?.location.network ?? null;
}

/** Bookings active on a given day for a network, with their bound media. */
export async function getActiveBookingsForDate(networkId: string, date: Date): Promise<PlaylistBooking[]> {
  const rows = await prisma.booking.findMany({
    where: {
      networkId,
      status: { not: "cancelled" },
      startDate: { lte: date },
      endDate: { gt: date },
    },
    include: { mediaAsset: true },
    orderBy: { slotIndex: "asc" },
  });

  return rows.map((b) => ({
    id: b.id,
    slotIndex: b.slotIndex,
    campaignId: b.campaignId,
    mediaAsset: b.mediaAsset
      ? {
          id: b.mediaAsset.id,
          contentHash: b.mediaAsset.contentHash,
          mimeType: b.mediaAsset.mimeType,
          sizeBytes: b.mediaAsset.sizeBytes,
          mediaType: b.mediaAsset.mediaType,
          durationSec: b.mediaAsset.durationSec,
          widthPx: b.mediaAsset.widthPx,
          heightPx: b.mediaAsset.heightPx,
        }
      : null,
  }));
}

/** Number of active devices on a network — the multiplier in expected play counts. */
export async function countActiveDevices(networkId: string): Promise<number> {
  return prisma.device.count({ where: { active: true, location: { networkId } } });
}
