import { describe, expect, it } from "vitest";
import {
  computePlaysPerHourPerSlot,
  computeExpectedPlayCount,
  computeDeliveryRatio,
  buildPlaylistSlots,
  loopDurationOf,
  hashPlaylist,
  checkHourStart,
  deriveDeviceStatus,
  selectRotatingMediaIndex,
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

const NOW = d("2026-09-15T12:00:00.000Z");

/** Fills in the rotation fields with the single-media default (no rotation). */
function booking(partial: {
  id: string;
  slotIndex: number;
  campaignId: string | null;
  mediaAsset: PlaylistBooking["mediaAsset"];
}): PlaylistBooking {
  return { startDate: d("2026-01-01T00:00:00.000Z"), mediaSequence: [], mediaRotationLoops: 1, ...partial };
}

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
  const loop: NetworkLoop = { slotCount: 6, slotDurationSec: 10, programmaticSlotIndex: null };
  const at = (slots: ReturnType<typeof buildPlaylistSlots>, slotIndex: number) =>
    slots.find((s) => s.slotIndex === slotIndex);

  it("leaves out unbooked slots and packs the rest back to back", () => {
    const bookings: PlaylistBooking[] = [
      booking({ id: "bk0", slotIndex: 0, campaignId: null, mediaAsset: media("m0", "sha256:000") }),
      booking({ id: "bk4", slotIndex: 4, campaignId: null, mediaAsset: media("m4", "sha256:444") }),
      booking({ id: "bk5", slotIndex: 5, campaignId: null, mediaAsset: media("m5", "sha256:555") }),
    ];
    const slots = buildPlaylistSlots(loop, bookings, NOW);
    expect(slots.map((s) => s.slotIndex)).toEqual([0, 4, 5]); // network slot numbers kept for proof of play
    expect(slots.map((s) => s.startOffsetSec)).toEqual([0, 10, 20]);
    expect(loopDurationOf(slots)).toBe(30);
  });

  it("with nothing booked, sends no slots — nothing is filled in automatically", () => {
    const slots = buildPlaylistSlots(loop, [], NOW);
    expect(slots).toEqual([]);
    expect(loopDurationOf(slots)).toBe(0);
  });

  it("keeps the reserved programmatic slot even when unsold", () => {
    const withSsp: NetworkLoop = { ...loop, programmaticSlotIndex: 5 };
    const slots = buildPlaylistSlots(withSsp, [booking({ id: "bk1", slotIndex: 1, campaignId: null, mediaAsset: media("m1", "h1") })], NOW);
    expect(slots.map((s) => [s.slotIndex, s.kind])).toEqual([
      [1, "direct"],
      [5, "programmatic"],
    ]);
  });

  it("leaves out a campaign booked without a creative yet, so nothing blank plays", () => {
    const slots = buildPlaylistSlots(
      loop,
      [
        booking({ id: "with", slotIndex: 0, campaignId: "c1", mediaAsset: media("m1", "h1") }),
        booking({ id: "without", slotIndex: 3, campaignId: "c2", mediaAsset: null }),
      ],
      NOW,
    );
    expect(slots.map((s) => s.slotIndex)).toEqual([0]);
    expect(loopDurationOf(slots)).toBe(10);
  });

  it("marks booked slots direct and attaches the bound media with a player URL", () => {
    const bookings: PlaylistBooking[] = [
      booking({ id: "bk1", slotIndex: 1, campaignId: "cmp1", mediaAsset: media("m1", "sha256:aaa") }),
    ];
    const slot = at(buildPlaylistSlots(loop, bookings, NOW), 1)!;
    expect(slot.kind).toBe("direct");
    expect(slot.campaignId).toBe("cmp1");
    expect(slot.media?.url).toBe("/api/player/media/m1");
    expect(slot.media?.contentHash).toBe("sha256:aaa");
  });

  it("serves a booked slot even on the programmatic index — sold revenue must still play", () => {
    const withSsp: NetworkLoop = { ...loop, programmaticSlotIndex: 5 };
    const bookings: PlaylistBooking[] = [
      booking({ id: "bk5", slotIndex: 5, campaignId: "bk5", mediaAsset: media("m5", "sha256:eee") }),
    ];
    const slot = at(buildPlaylistSlots(withSsp, bookings, NOW), 5)!;
    expect(slot.kind).toBe("direct");
    expect(slot.campaignId).toBe("bk5");
  });

  it("ignores bookings pointing outside the configured slot range", () => {
    const bookings: PlaylistBooking[] = [
      booking({ id: "stale", slotIndex: 9, campaignId: "stale", mediaAsset: media("m9", "sha256:zzz") }),
    ];
    const slots = buildPlaylistSlots(loop, bookings, NOW);
    expect(slots.some((s) => s.campaignId === "stale")).toBe(false);
  });
});

describe("hashPlaylist", () => {
  const loop: NetworkLoop = { slotCount: 6, slotDurationSec: 10, programmaticSlotIndex: 5 };
  const bookings: PlaylistBooking[] = [
    booking({ id: "bk1", slotIndex: 1, campaignId: "cmp1", mediaAsset: media("m1", "sha256:aaa") }),
  ];

  it("is stable across repeated resolution of unchanged content", () => {
    const a = hashPlaylist(loop, buildPlaylistSlots(loop, bookings, NOW));
    const b = hashPlaylist(loop, buildPlaylistSlots(loop, bookings, NOW));
    expect(a).toBe(b);
  });

  it("is independent of the order bookings arrive in", () => {
    const two: PlaylistBooking[] = [
      booking({ id: "bk1", slotIndex: 1, campaignId: null, mediaAsset: media("m1", "sha256:aaa") }),
      booking({ id: "bk3", slotIndex: 3, campaignId: null, mediaAsset: media("m3", "sha256:ccc") }),
    ];
    const forwards = hashPlaylist(loop, buildPlaylistSlots(loop, two, NOW));
    const backwards = hashPlaylist(loop, buildPlaylistSlots(loop, [...two].reverse(), NOW));
    expect(forwards).toBe(backwards);
  });

  it("changes when the media behind a slot changes", () => {
    const before = hashPlaylist(loop, buildPlaylistSlots(loop, bookings, NOW));
    const after = hashPlaylist(
      loop,
      buildPlaylistSlots(loop, [{ ...bookings[0], mediaAsset: media("m1", "sha256:CHANGED") }], NOW),
    );
    expect(after).not.toBe(before);
  });

  it("changes when the loop is re-packed (a slot sold or freed elsewhere)", () => {
    const one = hashPlaylist(loop, buildPlaylistSlots(loop, bookings, NOW));
    const extra = booking({ id: "bk0", slotIndex: 0, campaignId: null, mediaAsset: media("m0", "sha256:000") });
    expect(hashPlaylist(loop, buildPlaylistSlots(loop, [extra, ...bookings], NOW))).not.toBe(one);
  });

  it("changes when a slot is sold or freed", () => {
    const sold = hashPlaylist(loop, buildPlaylistSlots(loop, bookings, NOW));
    const empty = hashPlaylist(loop, buildPlaylistSlots(loop, [], NOW));
    expect(sold).not.toBe(empty);
  });

  it("changes when the loop structure itself is reconfigured", () => {
    const sixByTen = hashPlaylist(loop, buildPlaylistSlots(loop, bookings, NOW));
    const wider: NetworkLoop = { ...loop, slotDurationSec: 15 };
    expect(hashPlaylist(wider, buildPlaylistSlots(wider, bookings, NOW))).not.toBe(sixByTen);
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

describe("selectRotatingMediaIndex (round-robin creatives in one slot)", () => {
  const start = d("2026-09-01T00:00:00.000Z");

  it("plays the first item for the whole first cycle", () => {
    // loopsPerMedia=1, loop=60s: item 0 for the first 60s after start.
    expect(selectRotatingMediaIndex(3, 1, 60, start, d("2026-09-01T00:00:00.000Z"))).toBe(0);
    expect(selectRotatingMediaIndex(3, 1, 60, start, d("2026-09-01T00:00:59.000Z"))).toBe(0);
  });

  it("advances to the next item once its cycles have elapsed", () => {
    expect(selectRotatingMediaIndex(3, 1, 60, start, d("2026-09-01T00:01:00.000Z"))).toBe(1);
    expect(selectRotatingMediaIndex(3, 1, 60, start, d("2026-09-01T00:02:00.000Z"))).toBe(2);
  });

  it("wraps back to the first item after the whole list has played", () => {
    expect(selectRotatingMediaIndex(3, 1, 60, start, d("2026-09-01T00:03:00.000Z"))).toBe(0);
  });

  it("honours loopsPerMedia — several loop cycles per item before switching", () => {
    // 10 loops * 60s = 600s per item.
    expect(selectRotatingMediaIndex(2, 10, 60, start, d("2026-09-01T00:09:59.000Z"))).toBe(0);
    expect(selectRotatingMediaIndex(2, 10, 60, start, d("2026-09-01T00:10:00.000Z"))).toBe(1);
  });

  it("is a pure function of elapsed time — restarting the process changes nothing", () => {
    // Same inputs, computed independently "twice", must agree — there is no
    // hidden counter to drift out of sync.
    const at = d("2026-09-03T05:17:00.000Z");
    expect(selectRotatingMediaIndex(4, 2, 60, start, at)).toBe(selectRotatingMediaIndex(4, 2, 60, start, at));
  });

  it("degrades safely to index 0 for a zero or single-item list, or invalid config", () => {
    expect(selectRotatingMediaIndex(0, 1, 60, start, d("2026-09-01T00:05:00.000Z"))).toBe(0);
    expect(selectRotatingMediaIndex(1, 1, 60, start, d("2026-09-01T00:05:00.000Z"))).toBe(0);
    expect(selectRotatingMediaIndex(3, 0, 60, start, d("2026-09-01T00:05:00.000Z"))).toBe(0);
    expect(selectRotatingMediaIndex(3, 1, 0, start, d("2026-09-01T00:05:00.000Z"))).toBe(0);
  });

  it("never looks backward in time — a booking queried before its own start plays item 0", () => {
    expect(selectRotatingMediaIndex(3, 1, 60, start, d("2026-08-31T00:00:00.000Z"))).toBe(0);
  });
});

describe("buildPlaylistSlots with a rotation list", () => {
  const loop: NetworkLoop = { slotCount: 6, slotDurationSec: 10, programmaticSlotIndex: null };
  const rotationStart = d("2026-09-01T00:00:00.000Z");

  it("serves the rotation's current item instead of the legacy single mediaAsset", () => {
    const rotating: PlaylistBooking = {
      id: "bkR",
      slotIndex: 0,
      startDate: rotationStart,
      campaignId: null,
      mediaAsset: media("legacy", "sha256:legacy"), // must be ignored while mediaSequence is non-empty
      mediaSequence: [media("m1", "sha256:aaa"), media("m2", "sha256:bbb")],
      mediaRotationLoops: 1,
    };
    // Only slot 0 is booked, so the packed loop is 10 s: item 0 for the first 10 s.
    const first = buildPlaylistSlots(loop, [rotating], d("2026-09-01T00:00:05.000Z"));
    expect(first[0].media?.contentHash).toBe("sha256:aaa");

    const second = buildPlaylistSlots(loop, [rotating], d("2026-09-01T00:00:15.000Z"));
    expect(second[0].media?.contentHash).toBe("sha256:bbb");
  });

  it("falls back to the single mediaAsset when the rotation list is empty — no behaviour change for existing bookings", () => {
    const legacyOnly: PlaylistBooking = {
      id: "bkL",
      slotIndex: 0,
      startDate: rotationStart,
      campaignId: null,
      mediaAsset: media("legacy", "sha256:legacy"),
      mediaSequence: [],
      mediaRotationLoops: 1,
    };
    const slots = buildPlaylistSlots(loop, [legacyOnly], d("2026-09-05T12:00:00.000Z"));
    expect(slots[0].media?.contentHash).toBe("sha256:legacy");
  });

  it("keeps the playlist hash stable across a rotation boundary — rotation is a player-local concern now", () => {
    // The cursor advancing on its own must NOT look like a playlist change:
    // that would make playlistUpToDate flap every cycle for any rotating
    // slot, even though the booking/rotation membership never changed.
    const rotating: PlaylistBooking = {
      id: "bkR",
      slotIndex: 0,
      startDate: rotationStart,
      campaignId: null,
      mediaAsset: null,
      mediaSequence: [media("m1", "sha256:aaa"), media("m2", "sha256:bbb")],
      mediaRotationLoops: 1,
    };
    const before = hashPlaylist(loop, buildPlaylistSlots(loop, [rotating], d("2026-09-01T00:00:30.000Z")));
    const after = hashPlaylist(loop, buildPlaylistSlots(loop, [rotating], d("2026-09-01T00:01:30.000Z")));
    expect(before).toBe(after);
  });

  it("still changes the playlist hash when the rotation membership itself changes", () => {
    const original: PlaylistBooking = {
      id: "bkR",
      slotIndex: 0,
      startDate: rotationStart,
      campaignId: null,
      mediaAsset: null,
      mediaSequence: [media("m1", "sha256:aaa"), media("m2", "sha256:bbb")],
      mediaRotationLoops: 1,
    };
    const changed: PlaylistBooking = { ...original, mediaSequence: [media("m1", "sha256:aaa"), media("m3", "sha256:ccc")] };
    const before = hashPlaylist(loop, buildPlaylistSlots(loop, [original], d("2026-09-01T00:00:30.000Z")));
    const after = hashPlaylist(loop, buildPlaylistSlots(loop, [changed], d("2026-09-01T00:00:30.000Z")));
    expect(before).not.toBe(after);
  });

  it("exposes the full rotation list and hold-length on the slot, for the player to rotate locally", () => {
    const rotating: PlaylistBooking = {
      id: "bkR",
      slotIndex: 0,
      startDate: rotationStart,
      campaignId: null,
      mediaAsset: null,
      mediaSequence: [media("m1", "sha256:aaa"), media("m2", "sha256:bbb")],
      mediaRotationLoops: 3,
    };
    const slots = buildPlaylistSlots(loop, [rotating], d("2026-09-01T00:00:30.000Z"));
    expect(slots[0].mediaRotation.map((m) => m.contentHash)).toEqual(["sha256:aaa", "sha256:bbb"]);
    expect(slots[0].mediaRotationLoops).toBe(3);
  });

  it("leaves mediaRotation empty for a non-rotating (single-creative) booking", () => {
    const legacyOnly: PlaylistBooking = {
      id: "bkL",
      slotIndex: 0,
      startDate: rotationStart,
      campaignId: null,
      mediaAsset: media("legacy", "sha256:legacy"),
      mediaSequence: [],
      mediaRotationLoops: 1,
    };
    const slots = buildPlaylistSlots(loop, [legacyOnly], d("2026-09-05T12:00:00.000Z"));
    expect(slots[0].mediaRotation).toEqual([]);
  });
});
