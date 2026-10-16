import { NextResponse } from "next/server";
import { authenticateDevice } from "@/server/signage/player-auth";
import {
  getActiveCampaignsForLocation,
  buildPlaylistSlots,
  hashPlaylist,
  computePlaysPerHourPerSlot,
  loopDurationOf,
} from "@/server/signage/queries";
import { hasCapability, INFO_CAPABILITY } from "@/server/info/config";
import { withoutInfoScreens } from "@/server/info/playlist";

/** How often a player should re-poll. Server-controlled so the cadence can be tuned without an app release. */
const NEXT_POLL_SECONDS = 300;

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

  const bookings = await getActiveCampaignsForLocation(device.locationId, now, device.screen);
  const resolved = buildPlaylistSlots(loop, bookings, now);
  const playlistVersion = hashPlaylist(loop, resolved);
  // Info screens go only to builds that can draw them (see server/info/playlist.ts).
  const canRenderInfo = hasCapability(req.headers.get("x-player-capabilities"), INFO_CAPABILITY);
  const slots = canRenderInfo ? resolved : withoutInfoScreens(resolved);

  return NextResponse.json({
    playlistVersion,
    generatedAt: now.toISOString(),
    serverTime: now.toISOString(),
    nextPollSeconds: NEXT_POLL_SECONDS,
    // The packed loop: unbooked slots are left out (buildPlaylistSlots), so
    // these describe what the screen actually plays, not the network's grid.
    // Nothing booked → no slots at all; nothing is filled in automatically.
    loop: {
      slotCount: slots.length,
      slotDurationSec: loop.slotDurationSec,
      loopDurationSec: loopDurationOf(slots),
      playsPerHourPerSlot: computePlaysPerHourPerSlot(slots.length, loop.slotDurationSec),
    },
    // fallbackMedia stays in the wire format for older builds but is always
    // null: there is no house creative; a placeholder is booked explicitly.
    slots: slots.map((slot) => ({ ...slot, fallbackMedia: null })),
  });
}
