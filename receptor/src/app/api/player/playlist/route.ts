import { NextResponse } from "next/server";
import { authenticateDevice } from "@/server/signage/player-auth";
import {
  resolveDevicePlaylist,
  computePlaysPerHourPerSlot,
  loopDurationOf,
  type PlaylistSlot,
} from "@/server/signage/queries";
import { hasCapability, INFO_CAPABILITY } from "@/server/info/config";
import { withoutInfoScreens } from "@/server/info/playlist";

/**
 * How often a player should re-poll. Server-controlled so the cadence can be tuned without an app release.
 * Hourly is only a safety net: the heartbeat (every minute) carries playlistVersion, and a player fetches
 * at once when it differs. Was 300 s until 2026-12-09 (user: cut mobile data; ~0.5 MB/screen/day).
 */
const NEXT_POLL_SECONDS = 3600;

/**
 * GET /api/player/playlist
 *
 * The playout loop for the calling device's screen (location), for today —
 * only the bookings sold for that screen, at their per-screen slots.
 *
 * Response shape deliberately mirrors Broadsign Air's `generate` endpoint
 * (ordered slots, offset + duration + media location) so the Android app can
 * run one internal playlist model and switch only the *source* per slot:
 * direct slots from here, the programmatic slot from Broadsign.
 */
export async function GET(req: Request) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { device } = auth;

  const now = new Date();
  const loop = {
    slotCount: device.slotCount,
    slotDurationSec: device.slotDurationSec,
    programmaticSlotIndex: device.programmaticSlotIndex,
  };

  const resolved = await resolveDevicePlaylist(device, loop, now);
  const playlistVersion = resolved.playlistVersion;
  // Info screens go only to builds that can draw them (see server/info/playlist.ts).
  const canRenderInfo = hasCapability(req.headers.get("x-player-capabilities"), INFO_CAPABILITY);
  const forPlayer = (s: PlaylistSlot[]) => (canRenderInfo ? s : withoutInfoScreens(s));
  const slots = forPlayer(resolved.slots);
  const describeLoop = (s: PlaylistSlot[]) => ({
    slotCount: s.length,
    slotDurationSec: loop.slotDurationSec,
    loopDurationSec: loopDurationOf(s),
    playsPerHourPerSlot: computePlaysPerHourPerSlot(s.length, loop.slotDurationSec),
  });

  return NextResponse.json({
    playlistVersion,
    generatedAt: now.toISOString(),
    serverTime: now.toISOString(),
    nextPollSeconds: NEXT_POLL_SECONDS,
    // The packed loop: unbooked slots are left out (buildPlaylistSlots), so
    // these describe what the screen actually plays, not the network's grid.
    // Nothing booked → no slots at all; nothing is filled in automatically.
    loop: describeLoop(slots),
    slots,
    // Pre-loaded future loops (next 60 days), so a screen offline for weeks
    // still switches on time; every media file in them is downloadable now.
    upcoming: resolved.upcoming.map((u) => {
      const s = forPlayer(u.slots);
      return { effectiveFrom: u.effectiveFrom.toISOString(), playlistVersion: u.playlistVersion, loop: describeLoop(s), slots: s };
    }),
  });
}
