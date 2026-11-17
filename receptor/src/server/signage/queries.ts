import "server-only";
import { isPersistentPlaybackError } from "@/lib/playback-error";
import { createHash } from "node:crypto";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";
import { ACTIVE_CAMPAIGN_STATUSES } from "@/server/booking/queries";
import { fitsFullHd } from "@/server/signage/rendition-pick";
import { addDays, budapestDay, budapestDayStart } from "@/lib/budapest-time";

/**
 * Signage / CMS layer: loop maths, playlist resolution and device status.
 *
 * Everything in the first half of this file is a pure function taking plain
 * data, so it can be unit-tested without a request context — the same pattern
 * used by checkLocationActivation (server/contracts/queries.ts) and
 * checkCampaignApproval (server/campaign/queries.ts). The database-touching
 * helpers at the bottom only assemble inputs for them.
 */

/**
 * Marks simulated play logs so fabricated rows stay identifiable forever, even
 * if a development database is later copied somewhere it shouldn't be.
 */
export const SIMULATED_PLAY_MARKER = "SIMULATED";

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

/**
 * What actually reached the screen from summed play-log rows. A play the
 * player marked as failed (errorCount — a decoder error, or since player
 * 0.2.97 a slot where nothing rendered) is never delivery, so it is taken off
 * playCount; playedMs is reduced in the same proportion (a row is a whole hour
 * and does not say how long each failed play ran).
 */
export function deliveredFromSums(sum: { playCount: number | null; errorCount: number | null; playedMs?: number | null }): {
  plays: number;
  playedMs: number;
} {
  const plays = sum.playCount ?? 0;
  const good = Math.max(0, plays - (sum.errorCount ?? 0));
  const ms = sum.playedMs ?? 0;
  return { plays: good, playedMs: plays > 0 ? Math.round((ms * good) / plays) : 0 };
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
  /** Only booked slots are sent ("direct"), plus a configured programmatic reservation. */
  kind: "direct" | "programmatic";
  campaignId: string | null;
  media: PlaylistMedia | null;
  /**
   * The full ordered rotation, for a player that wants to switch locally on
   * its own loop clock instead of waiting for the next poll. Empty when
   * there is no rotation (single fixed creative, or no booking) — `media`
   * above is always the poll-time-resolved current item either way, so an
   * older player that ignores this field keeps working unchanged.
   */
  mediaRotation: PlaylistMedia[];
  /** How many full network-loop cycles each mediaRotation item holds before advancing. Meaningless when mediaRotation is empty. */
  mediaRotationLoops: number;
};

export type NetworkLoop = {
  slotCount: number;
  slotDurationSec: number;
  programmaticSlotIndex: number | null;
};

export type PlaylistMediaSource = {
  id: string;
  contentHash: string;
  mimeType: string;
  sizeBytes: number;
  mediaType: string;
  durationSec: number;
  widthPx: number;
  heightPx: number;
};

export type PlaylistBooking = {
  id: string;
  slotIndex: number;
  startDate: Date;
  campaignId: string | null;
  mediaAsset: PlaylistMediaSource | null;
  /**
   * Ordered round-robin rotation (REQ: several videos in one slot, cycling
   * through all of them). Empty for the common case of a single fixed
   * creative, in which case mediaAsset above is what plays — this list is
   * additive, never a replacement requirement.
   */
  mediaSequence: PlaylistMediaSource[];
  /** How many full network-loop cycles each mediaSequence item plays before rotating. */
  mediaRotationLoops: number;
  /** Exclusive end day (date-only, like startDate). Optional for hand-built test bookings. */
  endDate?: Date;
};

/**
 * Picks which item of a rotation is current, as a pure function of elapsed
 * time — no stored counter, so it needs no state and stays correct across
 * restarts or a missed poll.
 *
 * Anchored on the booking's own startDate rather than a shared epoch: a
 * rotation always begins at item 0 exactly when the booking starts, which
 * keeps this testable with fixed dates and independent of any global clock
 * convention. All devices see the same answer because the server resolves it
 * once per request; players never compute this themselves.
 */
export function selectRotatingMediaIndex(
  itemCount: number,
  loopsPerMedia: number,
  loopDurationSec: number,
  bookingStartDate: Date,
  now: Date,
): number {
  if (itemCount <= 0) return 0;
  if (loopsPerMedia <= 0 || loopDurationSec <= 0) return 0;
  const elapsedSec = Math.max(0, (now.getTime() - bookingStartDate.getTime()) / 1000);
  const cycleDurationSec = loopsPerMedia * loopDurationSec;
  const cyclesElapsed = Math.floor(elapsedSec / cycleDurationSec);
  return cyclesElapsed % itemCount;
}

function toPlaylistMedia(source: PlaylistMediaSource): PlaylistMedia {
  return {
    id: source.id,
    url: `/api/player/media/${source.id}`,
    contentHash: source.contentHash,
    mimeType: source.mimeType,
    sizeBytes: source.sizeBytes,
    mediaType: source.mediaType,
    durationSec: source.durationSec,
    widthPx: source.widthPx,
    heightPx: source.heightPx,
  };
}

/**
 * Builds the loop one screen plays from its already-filtered bookings.
 *
 * Slot kind resolution: a booking always wins. If a booking exists on the
 * network's programmatic index the slot is served as "direct" — that booking
 * is real sold revenue, and refusing to play it would be worse than the
 * reservation being violated. Preventing such a booking is the job of the
 * booking form (Phase 3), not of playout.
 *
 * Unbooked slots are left out: the loop is only as long as what is actually
 * sold (plus the programmatic slot), so a screen with three campaigns loops
 * every 30 s and each advertiser plays more often. The network's slotCount
 * stays the maximum and the basis of the guaranteed (sold) plays. Slots keep their
 * network slotIndex (proof of play is keyed on it); start offsets are packed.
 * Nothing is filled in automatically: with nothing booked (and no
 * programmatic slot) the loop is empty — a placeholder such as the
 * infotainment screen plays only where it is booked as a campaign.
 *
 * `now` decides which rotation item is current for a booking with a
 * mediaSequence — a required parameter, not read from the clock internally,
 * so this stays a pure function and the rotation is testable with fixed dates.
 */
export function buildPlaylistSlots(loop: NetworkLoop, allBookings: PlaylistBooking[], now: Date): PlaylistSlot[] {
  // A campaign booked before its creative arrived (user, 2026-11-17) holds its slot for
  // booking purposes but has nothing to play: leave it out like an unbooked slot, so the
  // screen never shows 10 s of nothing.
  const bookings = allBookings.filter((b) => b.mediaSequence.length > 0 || b.mediaAsset);
  const bySlot = new Map<number, PlaylistBooking>();
  const displaced: PlaylistBooking[] = [];
  for (const b of bookings) {
    if (b.slotIndex < 0 || b.slotIndex >= loop.slotCount) continue;
    if (bySlot.has(b.slotIndex)) displaced.push(b);
    else bySlot.set(b.slotIndex, b);
  }
  // Partner campaigns are booked by per-day capacity, not by a fixed slot, so
  // two may share an index on some day. Nothing is dropped: a clash moves to a
  // free index (order within the loop carries no meaning).
  for (const b of displaced) {
    const free = Array.from({ length: loop.slotCount }, (_, i) => i).find(
      (i) => !bySlot.has(i) && i !== loop.programmaticSlotIndex,
    );
    if (free !== undefined) bySlot.set(free, { ...b, slotIndex: free });
  }

  const kept = Array.from({ length: loop.slotCount }, (_, i) => i).filter(
    (i) => bySlot.has(i) || i === loop.programmaticSlotIndex,
  );
  // Rotation advances per loop the player actually plays — the packed one.
  const loopDurationSec = Math.max(kept.length, 1) * loop.slotDurationSec;

  return kept.map((slotIndex, position) => {
    const booking = bySlot.get(slotIndex);
    const base = {
      slotIndex,
      startOffsetSec: position * loop.slotDurationSec,
      durationSec: loop.slotDurationSec,
    };

    if (booking) {
      const current =
        booking.mediaSequence.length > 0
          ? booking.mediaSequence[
              selectRotatingMediaIndex(
                booking.mediaSequence.length,
                booking.mediaRotationLoops,
                loopDurationSec,
                booking.startDate,
                now,
              )
            ]
          : booking.mediaAsset;

      return {
        ...base,
        kind: "direct" as const,
        campaignId: booking.campaignId,
        media: current ? toPlaylistMedia(current) : null,
        mediaRotation: booking.mediaSequence.map(toPlaylistMedia),
        mediaRotationLoops: booking.mediaRotationLoops,
      };
    }

    return {
      ...base,
      // Only the programmatic reservation reaches here: unbooked slots were left out above.
      kind: "programmatic" as const,
      campaignId: null,
      media: null,
      mediaRotation: [],
      mediaRotationLoops: 0,
    };
  });
}

/** Seconds one pass of a built loop takes (packed: only the slots that remain). */
export function loopDurationOf(slots: PlaylistSlot[]): number {
  return slots.reduce((sum, s) => sum + s.durationSec, 0);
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
      .map((s) => [
        s.slotIndex,
        s.kind,
        // Same value the version always hashed (bookingId was campaignId's alias).
        s.campaignId ?? "",
        // A rotation's membership, not which item happens to be current right
        // now — the cursor advances every cycle on its own, and that must
        // never itself change the version (it would make `playlistUpToDate`
        // flap for every rotating slot regardless of whether anything about
        // the booking actually changed).
        s.mediaRotation.length > 0 ? s.mediaRotation.map((m) => m.contentHash) : (s.media?.contentHash ?? ""),
        s.mediaRotationLoops,
        s.durationSec,
        s.startOffsetSec,
      ]),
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

/**
 * Campaigns a given screen (location) plays on the Budapest day of `date`,
 * with their per-screen slot and bound media. A campaign only plays on the
 * screens it was sold for — two screens on the same network can run
 * different loops. Campaign days are Budapest calendar days, so a campaign
 * from 1 November starts at 00:00 Budapest time (lib/budapest-time.ts).
 */
export async function getActiveCampaignsForLocation(
  locationId: string,
  date: Date,
): Promise<PlaylistBooking[]> {
  const day = budapestDay(date);
  return activeOnDay(await loadLocationCampaigns(locationId, day, day), day);
}

/** A rotation item with its own optional play window (partner store videos). */
type DatedSource = { source: PlaylistMediaSource; startDate: Date | null; endDate: Date | null };

type LoadedBooking = PlaylistBooking & {
  endDate: Date;
  /** Rotation items with their windows; mediaSequence is filtered from these per day. */
  items: DatedSource[];
  /** A partner's own spot: left out of the loop on a day it has nothing to show. */
  partner: boolean;
};

/** Bookings (campaigns) on a screen overlapping the days [fromDay, toDay], with the file each one plays. */
async function loadLocationCampaigns(
  locationId: string,
  fromDay: Date,
  toDay: Date,
): Promise<LoadedBooking[]> {
  const rows = await prisma.campaignScreen.findMany({
    where: {
      locationId,
      campaign: { status: { in: ACTIVE_CAMPAIGN_STATUSES }, startDate: { lte: toDay }, endDate: { gt: fromDay } },
    },
    include: {
      campaign: {
        include: {
          mediaAsset: { include: { renditions: true } },
          media: { orderBy: { position: "asc" }, include: { mediaAsset: { include: { renditions: true } } } },
        },
      },
    },
    orderBy: { slotIndex: "asc" },
  });


  return rows.map(({ slotIndex, campaign: c }) => {
    const items = c.media.flatMap((m) => {
      const source = playbackSource(m.mediaAsset);
      return source ? [{ source, startDate: m.startDate, endDate: m.endDate }] : [];
    });
    return {
      id: c.id,
      slotIndex,
      startDate: c.startDate,
      endDate: c.endDate,
      // A campaign is its own booking: the wire contract keeps both ids, equal.
      campaignId: c.id,
      mediaAsset: c.mediaAsset ? playbackSource(c.mediaAsset) : null,
      mediaSequence: items.map((i) => i.source),
      mediaRotationLoops: c.mediaRotationLoops,
      items,
      partner: c.partnerId !== null,
    };
  });
}

/**
 * The bookings that play on `day`, each with only the rotation items whose own
 * window covers that day. A partner spot left with nothing to show drops out,
 * so the loop shortens rather than showing black.
 */
function activeOnDay(bookings: LoadedBooking[], day: Date): LoadedBooking[] {
  return bookings
    .filter((b) => b.startDate <= day && b.endDate > day)
    .map((b) => {
      const items = b.items.filter((i) => (!i.startDate || i.startDate <= day) && (!i.endDate || i.endDate > day));
      return { ...b, mediaSequence: items.map((i) => i.source) };
    })
    .filter((b) => !b.partner || b.mediaSequence.length > 0 || b.mediaAsset !== null);
}

/** How far ahead pre-loaded loops ("upcoming") reach. */
export const UPCOMING_WINDOW_DAYS = 60;

export type UpcomingLoop = {
  /** UTC instant the loop starts (00:00 Budapest on the day it takes effect). */
  effectiveFrom: Date;
  playlistVersion: string;
  slots: PlaylistSlot[];
};

export type DevicePlaylist = {
  /** What plays now. */
  slots: PlaylistSlot[];
  /** Every later change within the window, each the complete loop until the next. */
  upcoming: UpcomingLoop[];
  /** Covers now AND upcoming, so a changed future schedule also makes players re-fetch. */
  playlistVersion: string;
};

/**
 * The loop a screen plays now plus every future loop within
 * UPCOMING_WINDOW_DAYS, so a screen that goes offline for weeks (no site
 * Wi-Fi) still switches to next month's campaigns on its own.
 *
 * A change can only happen at the start of a Budapest day (campaigns start and
 * end on whole days); consecutive days with an identical loop are merged.
 * Shared by the playlist route, the heartbeat and Lejátszók, so all three
 * agree on the version.
 */
export async function resolveDevicePlaylist(
  device: { locationId: string },
  loop: NetworkLoop,
  now: Date = new Date(),
): Promise<DevicePlaylist> {
  const today = budapestDay(now);
  const lastDay = addDays(today, UPCOMING_WINDOW_DAYS);
  const bookings = await loadLocationCampaigns(device.locationId, today, lastDay);

  const slots = buildPlaylistSlots(loop, activeOnDay(bookings, today), now);
  const currentVersion = hashPlaylist(loop, slots);

  // Days where some booking starts or ends: the only days the loop can change.
  // Rotation items with their own window (partner videos) can change it too.
  const boundaryDays = [
    ...new Set(
      bookings
        .flatMap((b) => [
          b.startDate.getTime(),
          b.endDate.getTime(),
          ...b.items.flatMap((i) => [i.startDate?.getTime(), i.endDate?.getTime()]),
        ])
        .filter((t): t is number => t !== undefined && t > today.getTime() && t <= lastDay.getTime()),
    ),
  ].sort((x, y) => x - y);

  const upcoming: UpcomingLoop[] = [];
  let previousVersion = currentVersion;
  for (const t of boundaryDays) {
    const day = new Date(t);
    const effectiveFrom = budapestDayStart(day);
    const daySlots = buildPlaylistSlots(loop, activeOnDay(bookings, day), effectiveFrom);
    const version = hashPlaylist(loop, daySlots);
    if (version === previousVersion) continue; // e.g. one campaign ends as an identical one starts
    upcoming.push({ effectiveFrom, playlistVersion: version, slots: daySlots });
    previousVersion = version;
  }

  const playlistVersion =
    upcoming.length === 0
      ? currentVersion
      : `sha256:${createHash("sha256")
          .update(JSON.stringify([currentVersion, ...upcoming.map((u) => [u.effectiveFrom.toISOString(), u.playlistVersion])]))
          .digest("hex")}`;

  return { slots, upcoming, playlistVersion };
}

type MediaWithRenditions = PlaylistMediaSource & {
  renditions: {
    id: string;
    contentHash: string;
    mimeType: string;
    sizeBytes: number;
    widthPx: number;
    heightPx: number;
    normalized: boolean;
  }[];
};

/**
 * The file a screen plays for a creative. A video plays its uniform Full HD
 * copy (renditions.ts) once that exists; everything else plays the master. A
 * master above Full HD without a copy is never sent (null): uploads refuse such
 * files, so only old data can reach this.
 */
export function playbackSource(m: MediaWithRenditions): PlaylistMediaSource | null {
  const uniform = m.mediaType === "video" ? m.renditions.find((r) => r.normalized) : undefined;
  if (uniform) {
    return {
      id: uniform.id,
      contentHash: uniform.contentHash,
      mimeType: uniform.mimeType,
      sizeBytes: uniform.sizeBytes,
      mediaType: m.mediaType,
      durationSec: m.durationSec,
      widthPx: uniform.widthPx,
      heightPx: uniform.heightPx,
    };
  }
  if (!fitsFullHd(m)) return null;
  return {
    id: m.id,
    contentHash: m.contentHash,
    mimeType: m.mimeType,
    sizeBytes: m.sizeBytes,
    mediaType: m.mediaType,
    durationSec: m.durationSec,
    widthPx: m.widthPx,
    heightPx: m.heightPx,
  };
}

/** Rows of the players' Excel export: id, address (the site's name when it has none), type. */
/** Metres with a Hungarian decimal comma; empty when not recorded. */
const metres = (m: number | null) => (m === null ? "" : String(Number(m.toFixed(3))).replace(".", ","));

export async function playerExportRows(): Promise<string[][]> {
  const devices = await prisma.device.findMany({
    where: { theftReportedAt: null },
    orderBy: { assetId: "asc" },
    include: { deviceType: true, location: true },
  });
  return [
    ["Sorszám", "Azonosító", "Cím", "Típus", "Formátum", "Koordináta (szélesség, hosszúság)", "Kijelzőfelület szélessége (m)", "Kijelzőfelület magassága (m)"],
    ...devices.map((d) => {
      const { latitude: lat, longitude: lng } = d.location;
      return [
        d.listNumber === null ? "" : String(d.listNumber),
        d.assetId,
        d.location.address || d.location.name,
        d.deviceType.name,
        // Portrait or landscape from the panel's pixel shape (all Demo Box screens are portrait).
        d.resolutionHeight > d.resolutionWidth ? "álló" : "fekvő",
        // 4 decimals, as in the sales address list (the source of truth for coordinates since 2026-11-11).
        lat !== null && lng !== null ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : "",
        metres(d.deviceType.widthM),
        metres(d.deviceType.heightM),
      ];
    }),
  ];
}

/** Number of active devices on a network. */
export async function countActiveDevices(networkId: string): Promise<number> {
  return prisma.device.count({ where: { active: true, location: { networkId } } });
}

/** Active devices per location — the multiplier in expected play counts is the devices on a booking's own screens. */
async function activeDevicesByLocation(): Promise<Map<string, number>> {
  const rows = await prisma.device.groupBy({ by: ["locationId"], where: { active: true }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.locationId, r._count._all]));
}

function devicesOn(locationIds: Iterable<string>, byLocation: Map<string, number>): number {
  let n = 0;
  for (const id of locationIds) n += byLocation.get(id) ?? 0;
  return n;
}

// ─────────────────────────────────────────────────────────────────────────
// Admin views
// ─────────────────────────────────────────────────────────────────────────

/** Hours two half-open intervals overlap. Screens run 24/7, so hours are the natural unit for expected plays. */
export function computeOverlapHours(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): number {
  const start = Math.max(aStart.getTime(), bStart.getTime());
  const end = Math.min(aEnd.getTime(), bEnd.getTime());
  if (end <= start) return 0;
  return (end - start) / 3_600_000;
}

export type MediaUsage = {
  bookingId: string;
  screenCount: number;
  networkName: string;
  campaignTitle: string;
  /** True when the asset is one of two or more creatives rotating in the campaign. */
  rotation: boolean;
};

export type MediaLibraryRow = {
  id: string;
  filename: string;
  mediaType: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  widthPx: number;
  heightPx: number;
  codecName: string | null;
  fps: number | null;
  contentHash: string;
  createdAt: Date;
  uploadedByName: string | null;
  usedBy: MediaUsage[];
  /** Smaller per-screen copies (e.g. "1080×1920"), largest first. */
  renditions: string[];
  /** The video has an audio track (Médiatár offers to remove it). */
  hasAudio: boolean;
  /**
   * Every campaign that used it has ended or was cancelled. Derived, like a campaign's Archivált: putting it in a
   * new campaign brings it back. A creative never used yet is not archived.
   */
  archived: boolean;
};

/** Media library with usage, so an operator can see what a creative is bound to before deleting it. */
export async function listMediaAssets(): Promise<MediaLibraryRow[]> {
  const assets = await prisma.mediaAsset.findMany({
    // Partner uploads are watched on the Partnerek page, not listed here.
    where: { partnerId: null },
    orderBy: { createdAt: "desc" },
    include: {
      uploadedBy: true,
      renditions: { select: { widthPx: true, heightPx: true, normalized: true }, orderBy: { widthPx: "desc" } },
      _count: { select: { campaigns: true, campaignMedia: true } },
      campaigns: {
        where: { status: { in: ACTIVE_CAMPAIGN_STATUSES }, endDate: { gt: new Date() } },
        include: { network: { select: { name: true } }, _count: { select: { screens: true } } },
      },
      campaignMedia: {
        where: { campaign: { status: { in: ACTIVE_CAMPAIGN_STATUSES }, endDate: { gt: new Date() } } },
        include: {
          campaign: {
            select: {
              id: true,
              title: true,
              network: { select: { name: true } },
              _count: { select: { screens: true, media: true } },
            },
          },
        },
      },
    },
  });

  return assets.map((a) => ({
    id: a.id,
    filename: a.filename,
    mediaType: a.mediaType,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    durationSec: a.durationSec,
    widthPx: a.widthPx,
    heightPx: a.heightPx,
    codecName: a.codecName,
    fps: a.fps,
    contentHash: a.contentHash,
    createdAt: a.createdAt,
    uploadedByName: a.uploadedBy?.name ?? null,
    usedBy: [
      ...a.campaigns.map((c) => ({
        bookingId: c.id,
        screenCount: c._count.screens,
        networkName: c.network.name,
        campaignTitle: c.title,
        rotation: false,
      })),
      ...a.campaignMedia.map((cm) => ({
        bookingId: cm.campaign.id,
        screenCount: cm.campaign._count.screens,
        networkName: cm.campaign.network.name,
        campaignTitle: cm.campaign.title,
        // The form keeps even a single creative in the rotation list; only two
        // or more actually rotate.
        rotation: cm.campaign._count.media > 1,
      })),
    ],
    // The uniform playback copy is labelled, never named: the creative keeps its own filename.
    renditions: a.renditions.map((r) => (r.normalized ? `egységes lejátszási változat ${r.widthPx}×${r.heightPx}` : `${r.widthPx}×${r.heightPx}`)),
    hasAudio: a.hasAudio,
    archived:
      a._count.campaigns + a._count.campaignMedia > 0 &&
      a.campaigns.length === 0 &&
      a.campaignMedia.length === 0,
  }));
}

export type PlayerRow = {
  id: string;
  assetId: string;
  locationName: string;
  networkName: string;
  active: boolean;
  status: DeviceStatus;
  lastSeenAt: Date | null;
  lastSeenIp: string | null;
  playerAppVersion: string | null;
  clockOffsetSec: number | null;
  clockDriftWarning: boolean;
  reportedPlaylistVersion: string | null;
  currentPlaylistVersion: string | null;
  playlistUpToDate: boolean | null;
  freeStorageBytes: number | null;
  freeMemoryBytes: number | null;
  uptimeSec: number | null;
  screenOn: boolean | null;
  networkType: string | null;
  lastPlaybackError: string | null;
  /** The error has been reported without a break for ≥ 2 h (src/lib/playback-error.ts). */
  playbackErrorPersistent: boolean;
  hasPendingRegistrationToken: boolean;
  registrationTokenExpiresAt: Date | null;
  /** Volume the player last reported (0–100), null until a v67+ player reports it. */
  audioPercent: number | null;
  /** Target of a remote volume command still waiting for the player's confirmation. */
  pendingVolumePercent: number | null;
  /** Brightness the player last reported (0–100), null until a player reports it. */
  brightnessPercent: number | null;
  /** Target of a remote brightness command still waiting for the player's confirmation. */
  pendingBrightnessPercent: number | null;
  /** Remote reboot: requested and still within its 5 minutes, not yet confirmed. */
  rebootPendingSince: Date | null;
  /** Remote reboot requested but not confirmed within 5 minutes (maintenance on site, or offline). */
  rebootExpiredAt: Date | null;
  lastRemoteRebootAt: Date | null;
  /** The player's own watchdog reboot after a lost connection (v94+). */
  lastConnectivityRebootAt: Date | null;
};

/** Beyond this the device clock can no longer be trusted to stamp play logs (FM-30). */
const CLOCK_DRIFT_WARNING_SEC = 60;

/**
 * The player fleet with derived runtime state.
 *
 * The expected playlist version is resolved per screen (location): bookings
 * target individual screens, so two devices can differ even on one network.
 */
export async function listPlayers(now: Date = new Date()): Promise<PlayerRow[]> {
  // A screen marked stolen leaves the fleet (Lejátszók, phone, dashboard
  // counts, Excel); it stays on Lopásvédelem, and its key keeps working so a
  // reconnect is still recorded.
  const devices = await prisma.device.findMany({
    where: { theftReportedAt: null },
    orderBy: { assetId: "asc" },
    include: { location: { include: { network: true } } },
  });

  const versionByScreen = new Map<string, string>();
  for (const d of devices) {
    if (versionByScreen.has(d.locationId)) continue;
    const network = d.location.network;
    const loop = {
      slotCount: network.slotCount,
      slotDurationSec: network.slotDurationSec,
      programmaticSlotIndex: network.programmaticSlotIndex,
    };
    const { playlistVersion } = await resolveDevicePlaylist({ locationId: d.locationId }, loop, now);
    versionByScreen.set(d.locationId, playlistVersion);
  }

  return devices.map((d) => {
    const status = deriveDeviceStatus(d, now);
    const currentPlaylistVersion = versionByScreen.get(d.locationId) ?? null;
    return {
      id: d.id,
      assetId: d.assetId,
      locationName: d.location.name,
      networkName: d.location.network.name,
      active: d.active,
      status,
      lastSeenAt: d.lastSeenAt,
      lastSeenIp: d.lastSeenIp,
      playerAppVersion: d.playerAppVersion,
      clockOffsetSec: d.lastClockOffsetSec,
      clockDriftWarning: d.lastClockOffsetSec !== null && Math.abs(d.lastClockOffsetSec) > CLOCK_DRIFT_WARNING_SEC,
      reportedPlaylistVersion: d.lastPlaylistVersion,
      currentPlaylistVersion,
      // Only meaningful once the device has reported a version at all.
      playlistUpToDate: d.lastPlaylistVersion ? d.lastPlaylistVersion === currentPlaylistVersion : null,
      freeStorageBytes: d.lastFreeStorageBytes === null ? null : Number(d.lastFreeStorageBytes),
      freeMemoryBytes: d.lastFreeMemoryBytes === null ? null : Number(d.lastFreeMemoryBytes),
      uptimeSec: d.lastUptimeSec,
      screenOn: d.lastScreenOn,
      networkType: d.lastNetworkType,
      lastPlaybackError: d.lastPlaybackError,
      playbackErrorPersistent: !!d.lastPlaybackError && isPersistentPlaybackError(d.playbackErrorSince, now),
      hasPendingRegistrationToken: Boolean(d.registrationToken && !d.registrationTokenUsedAt),
      registrationTokenExpiresAt: d.registrationTokenExpiresAt,
      audioPercent: d.audioPercent,
      pendingVolumePercent: pendingVolumeCommand(d, now)?.percent ?? null,
      brightnessPercent: d.brightnessPercent,
      pendingBrightnessPercent: pendingBrightnessCommand(d, now)?.percent ?? null,
      rebootPendingSince: pendingRebootCommand(d, now) ? d.rebootRequestedAt : null,
      rebootExpiredAt: d.rebootRequestId && !pendingRebootCommand(d, now) ? d.rebootRequestedAt : null,
      lastRemoteRebootAt: d.lastRemoteRebootAt,
      lastConnectivityRebootAt: d.lastConnectivityRebootAt,
    };
  });
}

export type CampaignDeliveryRow = {
  campaignId: string;
  deliveredPlays: number;
  expectedPlays: number;
  deliveryRatio: number;
  belowGuarantee: boolean;
};

/**
 * Delivered versus contractually expected plays for one calendar month.
 *
 * Computed live from PlayLog here; Phase 4 persists the same figures monthly
 * as CampaignPlayAggregate so they survive the 60-day raw-log purge. The month
 * is the right window because the 97% guarantee is itself monthly (FM-03).
 */
export async function getCampaignDeliveryForMonth(
  monthStart: Date,
  monthEnd: Date,
): Promise<Map<string, CampaignDeliveryRow>> {
  const delivered = await prisma.playLog.groupBy({
    by: ["campaignId"],
    where: { campaignId: { not: null }, hourStart: { gte: monthStart, lt: monthEnd } },
    _sum: { playCount: true, errorCount: true },
  });
  const deliveredByCampaign = new Map<string, number>();
  for (const row of delivered) {
    if (row.campaignId) deliveredByCampaign.set(row.campaignId, deliveredFromSums(row._sum).plays);
  }

  // Not "active" but "not cancelled": a campaign closed after it ran still
  // owes its expected plays for the months it was on air.
  const bookings = (
    await prisma.campaign.findMany({
      where: { status: { not: "cancelled" }, startDate: { lt: monthEnd }, endDate: { gt: monthStart } },
      include: { network: true, screens: { select: { locationId: true } } },
    })
  ).map((c) => ({ ...c, campaignId: c.id }));

  const byLocation = await activeDevicesByLocation();
  const expectedByCampaign = new Map<string, number>();

  for (const booking of bookings) {
    if (!booking.campaignId) continue;
    const hours = computeOverlapHours(booking.startDate, booking.endDate, monthStart, monthEnd);
    const expected = computeExpectedPlayCount({
      playsPerHourPerSlot: computePlaysPerHourPerSlot(booking.network.slotCount, booking.network.slotDurationSec),
      hours,
      deviceCount: devicesOn(booking.screens.map((x) => x.locationId), byLocation),
    });
    expectedByCampaign.set(booking.campaignId, (expectedByCampaign.get(booking.campaignId) ?? 0) + expected);
  }

  const result = new Map<string, CampaignDeliveryRow>();
  for (const campaignId of new Set([...deliveredByCampaign.keys(), ...expectedByCampaign.keys()])) {
    const deliveredPlays = deliveredByCampaign.get(campaignId) ?? 0;
    const expectedPlays = expectedByCampaign.get(campaignId) ?? 0;
    const deliveryRatio = computeDeliveryRatio(deliveredPlays, expectedPlays);
    result.set(campaignId, {
      campaignId,
      deliveredPlays,
      expectedPlays,
      deliveryRatio,
      // Only a shortfall against a real expectation counts; a campaign with no
      // expected plays this month is simply not running, not under-delivering.
      belowGuarantee: expectedPlays > 0 && deliveryRatio < DELIVERY_GUARANTEE_RATIO,
    });
  }
  return result;
}

// ─────────────────────────────────────────────────────────────────────────
// Monthly aggregation, run-rate projection and retention
// ─────────────────────────────────────────────────────────────────────────

export type CampaignNetworkAggregate = {
  campaignId: string;
  networkId: string;
  expectedPlayCount: number;
  playCount: number;
  playedMs: number;
  deliveryRatio: number;
  deviceCount: number;
};

/**
 * Per campaign and network figures for one month, ready to persist.
 *
 * Includes pairs that delivered nothing but were expected to: a campaign that
 * played zero times is exactly the case the 97% guarantee exists to catch, so
 * it must produce a row rather than being absent from the rollup.
 */
export async function computeCampaignNetworkAggregates(
  monthStart: Date,
  monthEnd: Date,
): Promise<CampaignNetworkAggregate[]> {
  const delivered = await prisma.playLog.groupBy({
    by: ["campaignId", "networkId"],
    where: { campaignId: { not: null }, hourStart: { gte: monthStart, lt: monthEnd } },
    _sum: { playCount: true, playedMs: true, errorCount: true },
  });

  // Not "active" but "not cancelled": a campaign closed after it ran still
  // owes its expected plays for the months it was on air.
  const bookings = (
    await prisma.campaign.findMany({
      where: { status: { not: "cancelled" }, startDate: { lt: monthEnd }, endDate: { gt: monthStart } },
      include: { network: true, screens: { select: { locationId: true } } },
    })
  ).map((c) => ({ ...c, campaignId: c.id }));

  const byLocation = await activeDevicesByLocation();
  const key = (campaignId: string, networkId: string) => `${campaignId}::${networkId}`;
  const rows = new Map<string, CampaignNetworkAggregate>();
  const screensByKey = new Map<string, Set<string>>();

  for (const booking of bookings) {
    if (!booking.campaignId) continue;
    const k = key(booking.campaignId, booking.networkId);
    const locationIds = booking.screens.map((x) => x.locationId);
    const expected = computeExpectedPlayCount({
      playsPerHourPerSlot: computePlaysPerHourPerSlot(booking.network.slotCount, booking.network.slotDurationSec),
      hours: computeOverlapHours(booking.startDate, booking.endDate, monthStart, monthEnd),
      deviceCount: devicesOn(locationIds, byLocation),
    });
    const screens = screensByKey.get(k) ?? new Set<string>();
    locationIds.forEach((id) => screens.add(id));
    screensByKey.set(k, screens);
    const existing = rows.get(k);
    rows.set(k, {
      campaignId: booking.campaignId,
      networkId: booking.networkId,
      expectedPlayCount: (existing?.expectedPlayCount ?? 0) + expected,
      playCount: existing?.playCount ?? 0,
      playedMs: existing?.playedMs ?? 0,
      deliveryRatio: 0,
      // Distinct screens the campaign is on in this network.
      deviceCount: devicesOn(screens, byLocation),
    });
  }

  for (const row of delivered) {
    if (!row.campaignId) continue;
    const k = key(row.campaignId, row.networkId);
    const existing = rows.get(k);
    rows.set(k, {
      campaignId: row.campaignId,
      networkId: row.networkId,
      expectedPlayCount: existing?.expectedPlayCount ?? 0,
      // Failed plays (errorCount) are not delivery — see deliveredFromSums.
      playCount: deliveredFromSums(row._sum).plays,
      playedMs: deliveredFromSums(row._sum).playedMs,
      deliveryRatio: 0,
      deviceCount: existing?.deviceCount ?? (await countActiveDevices(row.networkId)),
    });
  }

  return [...rows.values()].map((r) => ({
    ...r,
    deliveryRatio: computeDeliveryRatio(r.playCount, r.expectedPlayCount),
  }));
}

export type DeliveryProjection = {
  campaignId: string;
  deliveredPlays: number;
  expectedPlays: number;
  elapsedFraction: number;
  projectedPlays: number;
  projectedRatio: number;
  belowGuarantee: boolean;
};

/**
 * Minimum share of the month that must have elapsed before a projection is
 * trusted. On day one a handful of missing plays extrapolates to an enormous
 * apparent shortfall, and an alert nobody can act on is an alert people learn
 * to ignore.
 */
const MIN_ELAPSED_FRACTION_FOR_PROJECTION = 24 / (30 * 24);

/**
 * Projects month-end delivery from the run rate so far (FM-03 asks for a daily
 * projection rather than a post-hoc monthly check, because by month end the
 * shortfall is already contractual).
 */
export function projectDelivery(params: {
  campaignId: string;
  deliveredPlays: number;
  expectedPlays: number;
  monthStart: Date;
  monthEnd: Date;
  now: Date;
}): DeliveryProjection | null {
  const { campaignId, deliveredPlays, expectedPlays, monthStart, monthEnd, now } = params;
  if (expectedPlays <= 0) return null;
  // Guard against unusable inputs: NaN would compare false against the
  // guarantee threshold and silently suppress a real shortfall alert.
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(monthStart.getTime()) || !Number.isFinite(monthEnd.getTime())) {
    return null;
  }
  if (!Number.isFinite(deliveredPlays)) return null;

  const totalMs = monthEnd.getTime() - monthStart.getTime();
  const elapsedMs = Math.min(Math.max(now.getTime() - monthStart.getTime(), 0), totalMs);
  const elapsedFraction = totalMs > 0 ? elapsedMs / totalMs : 0;
  if (elapsedFraction < MIN_ELAPSED_FRACTION_FOR_PROJECTION) return null;

  const projectedPlays = Math.round(deliveredPlays / elapsedFraction);
  const projectedRatio = computeDeliveryRatio(projectedPlays, expectedPlays);

  return {
    campaignId,
    deliveredPlays,
    expectedPlays,
    elapsedFraction,
    projectedPlays,
    projectedRatio,
    belowGuarantee: projectedRatio < DELIVERY_GUARANTEE_RATIO,
  };
}

/** Delivery for a past month, read from the persisted rollup rather than raw logs (which are purged at 60 days). */
export async function getPersistedCampaignDelivery(monthStart: Date): Promise<Map<string, CampaignDeliveryRow>> {
  const rows = await prisma.campaignPlayAggregate.findMany({ where: { periodStart: monthStart } });

  const byCampaign = new Map<string, CampaignDeliveryRow>();
  for (const row of rows) {
    const existing = byCampaign.get(row.campaignId);
    const deliveredPlays = (existing?.deliveredPlays ?? 0) + row.playCount;
    const expectedPlays = (existing?.expectedPlays ?? 0) + row.expectedPlayCount;
    const deliveryRatio = computeDeliveryRatio(deliveredPlays, expectedPlays);
    byCampaign.set(row.campaignId, {
      campaignId: row.campaignId,
      deliveredPlays,
      expectedPlays,
      deliveryRatio,
      belowGuarantee: expectedPlays > 0 && deliveryRatio < DELIVERY_GUARANTEE_RATIO,
    });
  }
  return byCampaign;
}

/**
 * Delivery for any month: live from PlayLog for the current month (aggregates
 * are only refreshed daily), from the persisted rollup for past months (raw
 * rows may already be gone).
 */
export async function getCampaignDelivery(
  monthStart: Date,
  monthEnd: Date,
  now: Date = new Date(),
): Promise<Map<string, CampaignDeliveryRow>> {
  const isCurrentMonth = now >= monthStart && now < monthEnd;
  return isCurrentMonth
    ? getCampaignDeliveryForMonth(monthStart, monthEnd)
    : getPersistedCampaignDelivery(monthStart);
}

/** Distinct UTC month starts present in PlayLog older than the retention horizon. */
export async function findPurgeableMonths(now: Date = new Date()): Promise<Date[]> {
  const cutoff = new Date(now.getTime() - PLAY_LOG_RETENTION_DAYS * 24 * 3_600_000);
  const oldest = await prisma.playLog.findFirst({
    where: { hourStart: { lt: cutoff } },
    orderBy: { hourStart: "asc" },
    select: { hourStart: true },
  });
  if (!oldest) return [];

  const months: Date[] = [];
  const cutoffMonth = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth(), 1));
  let cursor = new Date(Date.UTC(oldest.hourStart.getUTCFullYear(), oldest.hourStart.getUTCMonth(), 1));

  // Only whole months strictly before the cutoff's own month are purgeable —
  // the cutoff month still contains rows inside the retention window.
  while (cursor < cutoffMonth) {
    months.push(cursor);
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }
  return months;
}

export type SignageKpis = {
  /** Screens that have completed registration — the fleet the CMS actually drives. */
  registeredPlayerCount: number;
  onlinePlayerCount: number;
  offlinePlayerCount: number;
  /** Registered screens whose running loop differs from what is booked (FM-59). */
  stalePlaylistCount: number;
  /** Delivered and expected plays from the 1st of the month up to `playsUpTo` (rolling, not the whole month). */
  playsThisMonth: number;
  expectedPlaysThisMonth: number;
  deliveryRatioThisMonth: number;
  playsUpTo: Date;
  /** Campaigns measured below the contractual guarantee over the same elapsed part of the month. */
  campaignsBelowGuarantee: number;
  activeCampaignCount: number;
  mediaAssetCount: number;
  mediaBytes: number;
};

/**
 * Where the dashboard's rolling month stops: the start of the previous hour,
 * so the last hour counted is complete and its play logs have had an hour to
 * arrive (players upload hourly). Never before the month's first instant.
 */
export function rollingDeliveryEnd(now: Date, monthStart: Date, monthEnd: Date): Date {
  const hourStart = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  const end = new Date(Math.min(monthEnd.getTime(), Math.max(monthStart.getTime(), hourStart - 3_600_000)));
  return end;
}

/**
 * Headline signage figures for the dashboard.
 *
 * Reuses listPlayers and the same delivery computation as /kampanyok, so the
 * figures cannot drift from those pages. Plays are rolling (user, 2026-11-04):
 * expected and delivered from the 1st up to the last complete hour, so the
 * percentage means something mid-month instead of climbing to 100 % by its end.
 */
export async function getSignageKpis(now: Date = new Date()): Promise<SignageKpis> {
  const { start: monthStart, end: monthEnd } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
  const playsUpTo = rollingDeliveryEnd(now, monthStart, monthEnd);

  const [players, delivery, media, activeCampaignCount] = await Promise.all([
    listPlayers(now),
    playsUpTo > monthStart
      ? getCampaignDeliveryForMonth(monthStart, playsUpTo)
      : Promise.resolve(new Map<string, CampaignDeliveryRow>()),
    prisma.mediaAsset.aggregate({ _count: { _all: true }, _sum: { sizeBytes: true } }),
    prisma.campaign.count({
      where: { status: { not: "cancelled" }, startDate: { lt: monthEnd }, endDate: { gt: monthStart } },
    }),
  ]);

  const registered = players.filter((p) => p.status !== "unregistered");
  const rows = [...delivery.values()];

  const playsThisMonth = rows.reduce((s, r) => s + r.deliveredPlays, 0);
  const expectedPlaysThisMonth = rows.reduce((s, r) => s + r.expectedPlays, 0);

  return {
    registeredPlayerCount: registered.length,
    onlinePlayerCount: registered.filter((p) => p.status === "online").length,
    offlinePlayerCount: registered.filter((p) => p.status === "offline").length,
    stalePlaylistCount: registered.filter((p) => p.playlistUpToDate === false).length,
    playsThisMonth,
    expectedPlaysThisMonth,
    deliveryRatioThisMonth: computeDeliveryRatio(playsThisMonth, expectedPlaysThisMonth),
    playsUpTo,
    campaignsBelowGuarantee: rows.filter((r) => r.belowGuarantee).length,
    activeCampaignCount,
    mediaAssetCount: media._count._all,
    mediaBytes: media._sum.sizeBytes ?? 0,
  };
}

function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Records bytes served to a device by the player media endpoint, bucketed by
 * UTC day. Called once per request from the media route (not from the
 * cookie-authenticated operator preview route, which serves no device) — a
 * device re-downloading its cache after losing registration shows up here as
 * a spike, which is the actual diagnostic value of this table.
 */
export async function recordDeviceBandwidth(deviceId: string, bytes: number, now: Date = new Date()): Promise<void> {
  if (bytes <= 0) return;
  const date = utcDayStart(now);
  await prisma.deviceBandwidthLog.upsert({
    where: { deviceId_date: { deviceId, date } },
    create: { deviceId, date, bytesServed: BigInt(bytes) },
    update: { bytesServed: { increment: BigInt(bytes) } },
  });
}

export type DeviceBandwidthUsage = { last7DaysBytes: number; last30DaysBytes: number };

/**
 * 7-day and 30-day rolling bandwidth totals per device, for the Lejátszók
 * list. Two aggregate queries (not one groupBy with a CASE) because SQLite's
 * groupBy in Prisma can't conditionally sum by date range in one pass.
 */
export async function getDeviceBandwidthUsage(now: Date = new Date()): Promise<Map<string, DeviceBandwidthUsage>> {
  const since7 = utcDayStart(new Date(now.getTime() - 7 * 86_400_000));
  const since30 = utcDayStart(new Date(now.getTime() - 30 * 86_400_000));

  const [last7, last30] = await Promise.all([
    prisma.deviceBandwidthLog.groupBy({
      by: ["deviceId"],
      where: { date: { gte: since7 } },
      _sum: { bytesServed: true },
    }),
    prisma.deviceBandwidthLog.groupBy({
      by: ["deviceId"],
      where: { date: { gte: since30 } },
      _sum: { bytesServed: true },
    }),
  ]);

  const usage = new Map<string, DeviceBandwidthUsage>();
  for (const row of last30) {
    usage.set(row.deviceId, { last7DaysBytes: 0, last30DaysBytes: Number(row._sum.bytesServed ?? BigInt(0)) });
  }
  for (const row of last7) {
    const existing = usage.get(row.deviceId);
    const last7DaysBytes = Number(row._sum.bytesServed ?? BigInt(0));
    if (existing) existing.last7DaysBytes = last7DaysBytes;
    else usage.set(row.deviceId, { last7DaysBytes, last30DaysBytes: 0 });
  }
  return usage;
}

// ─────────────────────────────────────────────────────────────────────────
// On-demand screenshot
// ─────────────────────────────────────────────────────────────────────────

/** A capture request the device has not picked up within this long is dropped — the screen is most likely offline. */
export const SCREENSHOT_REQUEST_TTL_MS = 5 * 60 * 1000;
/** The player keeps its JPEG under this by lowering quality; a larger body is refused. */
export const SCREENSHOT_MAX_BYTES = 128 * 1024;
/**
 * The box the player fits its image into. The player answers with a
 * filmstrip — 4 frames over 2 seconds side by side — so portrait screens
 * need a wide box for the frames to be legible.
 */
export const SCREENSHOT_WIDTH_PX = 960;
export const SCREENSHOT_HEIGHT_PX = 540;

/** The request id to hand to the device, or null when nothing is pending or the request has aged out. */
export function pendingScreenshotRequestId(
  device: { screenshotRequestId: string | null; screenshotRequestedAt: Date | null },
  now: Date = new Date(),
): string | null {
  if (!device.screenshotRequestId || !device.screenshotRequestedAt) return null;
  if (now.getTime() - device.screenshotRequestedAt.getTime() > SCREENSHOT_REQUEST_TTL_MS) return null;
  return device.screenshotRequestId;
}

/** A remote volume command the device has not confirmed within this long is dropped (as for screenshots). */
export const VOLUME_REQUEST_TTL_MS = 5 * 60 * 1000;

/** The setVolume command to hand to the device, or null when none is pending or it has aged out. */
export function pendingVolumeCommand(
  device: { volumeRequestId: string | null; volumeRequestPercent: number | null; volumeRequestedAt: Date | null },
  now: Date = new Date(),
): { requestId: string; percent: number } | null {
  if (!device.volumeRequestId || device.volumeRequestPercent === null || !device.volumeRequestedAt) return null;
  if (now.getTime() - device.volumeRequestedAt.getTime() > VOLUME_REQUEST_TTL_MS) return null;
  return { requestId: device.volumeRequestId, percent: device.volumeRequestPercent };
}

/** The setBrightness command to hand to the device (same rules as setVolume), or null. */
export function pendingBrightnessCommand(
  device: { brightnessRequestId: string | null; brightnessRequestPercent: number | null; brightnessRequestedAt: Date | null },
  now: Date = new Date(),
): { requestId: string; percent: number } | null {
  if (!device.brightnessRequestId || device.brightnessRequestPercent === null || !device.brightnessRequestedAt) return null;
  if (now.getTime() - device.brightnessRequestedAt.getTime() > VOLUME_REQUEST_TTL_MS) return null;
  return { requestId: device.brightnessRequestId, percent: device.brightnessRequestPercent };
}

/** The reboot command to hand to the device (same 5-minute lifecycle), or null. */
export function pendingRebootCommand(
  device: { rebootRequestId: string | null; rebootRequestedAt: Date | null },
  now: Date = new Date(),
): { requestId: string } | null {
  if (!device.rebootRequestId || !device.rebootRequestedAt) return null;
  if (now.getTime() - device.rebootRequestedAt.getTime() > VOLUME_REQUEST_TTL_MS) return null;
  return { requestId: device.rebootRequestId };
}

/** JPEG magic bytes (SOI + start of the next marker). Cheap guard so the table never holds arbitrary uploads. */
export function looksLikeJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
