import { describe, expect, it } from "vitest";
import {
  computePlaysPerHourPerSlot,
  computeExpectedPlayCount,
  computeDeliveryRatio,
  buildPlaylistSlots,
  hashPlaylist,
  checkHourStart,
  deriveDeviceStatus,
  PLAY_LOG_RETENTION_DAYS,
  type NetworkLoop,
  type PlaylistBooking,
} from "@/server/signage/queries";

const d = (s: string) => new Date(s);

const media = (id: string, hash: string) => ({
  id,
  contentHash: hash,
  mimeType: "video/mp4",
  sizeBytes: 1000,
  mediaType: "video",
  durationSec: 10,
  widthPx: 2160,
  heightPx: 3840,
});

describe("computePlaysPerHourPerSlot (REQ-M13-02: loop must stay configurable)", () => {
  it("is 60 for Demobox's 6 x 10s = 60s loop", () => {
    expect(computePlaysPerHourPerSlot(6, 10)).toBe(60);
  });

  it("is also 60 for Mallscreen's 4 x 15s = 60s loop", () => {
    expect(computePlaysPerHourPerSlot(4, 15)).toBe(60);
  });

  it("is 40 for a 6 x 15s = 90s loop — the value that would be wrong if 60 were hardcoded", () => {
    expect(computePlaysPerHourPerSlot(6, 15)).toBe(40);
  });

  it("returns 0 rather than Infinity for a degenerate loop", () => {
    expect(computePlaysPerHourPerSlot(0, 10)).toBe(0);
    expect(computePlaysPerHourPerSlot(6, 0)).toBe(0);
  });
});

describe("computeExpectedPlayCount", () => {
  it("matches the contractual 43,200 plays/month per slot per device (FM-03)", () => {
    // 60 plays/hour x 24h x 30 days, screens run 24/7.
    const playsPerHourPerSlot = computePlaysPerHourPerSlot(6, 10);
    expect(computeExpectedPlayCount({ playsPerHourPerSlot, hours: 24 * 30, deviceCount: 1 })).toBe(43_200);
  });

  it("scales by device count — a booking plays on every screen in the network", () => {
    const playsPerHourPerSlot = computePlaysPerHourPerSlot(6, 10);
    expect(computeExpectedPlayCount({ playsPerHourPerSlot, hours: 24 * 30, deviceCount: 3 })).toBe(129_600);
  });

  it("is 0 when any factor is missing, never NaN", () => {
    expect(computeExpectedPlayCount({ playsPerHourPerSlot: 60, hours: 0, deviceCount: 5 })).toBe(0);
    expect(computeExpectedPlayCount({ playsPerHourPerSlot: 60, hours: 100, deviceCount: 0 })).toBe(0);
  });
});

describe("computeDeliveryRatio", () => {
  it("computes the ratio used against the 97% guarantee", () => {
    expect(computeDeliveryRatio(43_200, 43_200)).toBe(1);
    expect(computeDeliveryRatio(41_040, 43_200)).toBeCloseTo(0.95, 5);
  });

  it("returns 0 instead of Infinity when nothing was expected", () => {
    expect(computeDeliveryRatio(10, 0)).toBe(0);
  });
});

describe("buildPlaylistSlots", () => {
  const loop: NetworkLoop = { slotCount: 6, slotDurationSec: 10, programmaticSlotIndex: 5 };

  it("produces one entry per slot with cumulative offsets covering the loop", () => {
    const slots = buildPlaylistSlots(loop, []);
    expect(slots).toHaveLength(6);
    expect(slots.map((s) => s.startOffsetSec)).toEqual([0, 10, 20, 30, 40, 50]);
    expect(slots.every((s) => s.durationSec === 10)).toBe(true);
  });

  it("marks the reserved index programmatic and other unsold slots empty", () => {
    const slots = buildPlaylistSlots(loop, []);
    expect(slots[5].kind).toBe("programmatic");
    expect(slots[0].kind).toBe("empty");
    expect(slots[5].media).toBeNull();
  });

  it("marks booked slots direct and attaches the bound media with a player URL", () => {
    const bookings: PlaylistBooking[] = [
      { id: "bk1", slotIndex: 1, campaignId: "cmp1", mediaAsset: media("m1", "sha256:aaa") },
    ];
    const slots = buildPlaylistSlots(loop, bookings);
    expect(slots[1].kind).toBe("direct");
    expect(slots[1].bookingId).toBe("bk1");
    expect(slots[1].campaignId).toBe("cmp1");
    expect(slots[1].media?.url).toBe("/api/player/media/m1");
    expect(slots[1].media?.contentHash).toBe("sha256:aaa");
  });

  it("serves a booked slot even on the programmatic index — sold revenue must still play", () => {
    const bookings: PlaylistBooking[] = [
      { id: "bk5", slotIndex: 5, campaignId: null, mediaAsset: media("m5", "sha256:eee") },
    ];
    const slots = buildPlaylistSlots(loop, bookings);
    expect(slots[5].kind).toBe("direct");
    expect(slots[5].bookingId).toBe("bk5");
  });

  it("keeps a booking without media as a direct slot with null media, so the player can fall back", () => {
    const bookings: PlaylistBooking[] = [{ id: "bk2", slotIndex: 2, campaignId: null, mediaAsset: null }];
    const slots = buildPlaylistSlots(loop, bookings);
    expect(slots[2].kind).toBe("direct");
    expect(slots[2].media).toBeNull();
  });

  it("ignores bookings pointing outside the configured slot range", () => {
    const bookings: PlaylistBooking[] = [
      { id: "stale", slotIndex: 9, campaignId: null, mediaAsset: media("m9", "sha256:zzz") },
    ];
    const slots = buildPlaylistSlots(loop, bookings);
    expect(slots).toHaveLength(6);
    expect(slots.some((s) => s.bookingId === "stale")).toBe(false);
  });
});

describe("hashPlaylist", () => {
  const loop: NetworkLoop = { slotCount: 6, slotDurationSec: 10, programmaticSlotIndex: 5 };
  const bookings: PlaylistBooking[] = [
    { id: "bk1", slotIndex: 1, campaignId: "cmp1", mediaAsset: media("m1", "sha256:aaa") },
  ];

  it("is stable across repeated resolution of unchanged content", () => {
    const a = hashPlaylist(loop, buildPlaylistSlots(loop, bookings));
    const b = hashPlaylist(loop, buildPlaylistSlots(loop, bookings));
    expect(a).toBe(b);
  });

  it("is independent of the order bookings arrive in", () => {
    const two: PlaylistBooking[] = [
      { id: "bk1", slotIndex: 1, campaignId: null, mediaAsset: media("m1", "sha256:aaa") },
      { id: "bk3", slotIndex: 3, campaignId: null, mediaAsset: media("m3", "sha256:ccc") },
    ];
    const forwards = hashPlaylist(loop, buildPlaylistSlots(loop, two));
    const backwards = hashPlaylist(loop, buildPlaylistSlots(loop, [...two].reverse()));
    expect(forwards).toBe(backwards);
  });

  it("changes when the media behind a slot changes", () => {
    const before = hashPlaylist(loop, buildPlaylistSlots(loop, bookings));
    const after = hashPlaylist(
      loop,
      buildPlaylistSlots(loop, [{ ...bookings[0], mediaAsset: media("m1", "sha256:CHANGED") }]),
    );
    expect(after).not.toBe(before);
  });

  it("changes when a slot is sold or freed", () => {
    const sold = hashPlaylist(loop, buildPlaylistSlots(loop, bookings));
    const empty = hashPlaylist(loop, buildPlaylistSlots(loop, []));
    expect(sold).not.toBe(empty);
  });

  it("changes when the loop structure itself is reconfigured", () => {
    const sixByTen = hashPlaylist(loop, buildPlaylistSlots(loop, bookings));
    const wider: NetworkLoop = { ...loop, slotDurationSec: 15 };
    expect(hashPlaylist(wider, buildPlaylistSlots(wider, bookings))).not.toBe(sixByTen);
  });
});

describe("checkHourStart (play-log idempotency guard)", () => {
  const now = d("2026-09-01T12:00:00.000Z");

  it("accepts the hour that just completed", () => {
    expect(checkHourStart(d("2026-09-01T11:00:00.000Z"), now)).toEqual({ ok: true });
  });

  it("accepts a late replay from within the retention window", () => {
    const late = new Date(now.getTime() - 30 * 24 * 3600_000);
    late.setUTCMinutes(0, 0, 0);
    expect(checkHourStart(late, now)).toEqual({ ok: true });
  });

  it("rejects anything older than the retention window — that month is already closed", () => {
    const tooOld = new Date(now.getTime() - (PLAY_LOG_RETENTION_DAYS + 1) * 24 * 3600_000);
    tooOld.setUTCMinutes(0, 0, 0);
    const result = checkHourStart(tooOld, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("older_than_retention");
  });

  it("rejects a future hour as suspected device clock drift (FM-30)", () => {
    const result = checkHourStart(d("2026-09-01T14:00:00.000Z"), now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("future_hour");
  });

  it("tolerates the current hour, which is only nominally ahead", () => {
    expect(checkHourStart(d("2026-09-01T12:00:00.000Z"), now)).toEqual({ ok: true });
  });

  it("rejects a timestamp that is not aligned to an exact hour", () => {
    const result = checkHourStart(d("2026-09-01T11:30:00.000Z"), now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_hour_aligned");
  });
});

describe("deriveDeviceStatus", () => {
  const now = d("2026-09-01T12:00:00.000Z");

  it("is unregistered before the player has ever exchanged its token", () => {
    expect(deriveDeviceStatus({ registeredAt: null, lastSeenAt: null }, now)).toBe("unregistered");
  });

  it("is online within three missed heartbeats", () => {
    const seen = new Date(now.getTime() - 90_000);
    expect(deriveDeviceStatus({ registeredAt: d("2026-01-01T00:00:00.000Z"), lastSeenAt: seen }, now)).toBe("online");
  });

  it("is offline once past the three-heartbeat window", () => {
    const seen = new Date(now.getTime() - 5 * 60_000);
    expect(deriveDeviceStatus({ registeredAt: d("2026-01-01T00:00:00.000Z"), lastSeenAt: seen }, now)).toBe("offline");
  });

  it("is offline when registered but never seen", () => {
    expect(deriveDeviceStatus({ registeredAt: d("2026-01-01T00:00:00.000Z"), lastSeenAt: null }, now)).toBe("offline");
  });
});
