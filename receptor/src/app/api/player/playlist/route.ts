import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";
import {
  getActiveCampaignsForLocation,
  buildPlaylistSlots,
  hashPlaylist,
  computePlaysPerHourPerSlot,
  type PlaylistMedia,
} from "@/server/signage/queries";
import { hasCapability, INFO_CAPABILITY, INFO_MEDIA_TYPE } from "@/server/info/config";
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

  const bookings = await getActiveCampaignsForLocation(device.locationId, now);
  const resolved = buildPlaylistSlots(loop, bookings, now);
  const playlistVersion = hashPlaylist(loop, resolved);
  // Info screens go only to builds that can draw them (see server/info/playlist.ts).
  const canRenderInfo = hasCapability(req.headers.get("x-player-capabilities"), INFO_CAPABILITY);
  const slots = canRenderInfo ? resolved : withoutInfoScreens(resolved);

  let fallbackMedia: PlaylistMedia | null = null;
  if (device.fallbackMediaAssetId) {
    const asset = await prisma.mediaAsset.findUnique({ where: { id: device.fallbackMediaAssetId } });
    if (asset && (canRenderInfo || asset.mediaType !== INFO_MEDIA_TYPE)) {
      fallbackMedia = {
        id: asset.id,
        url: `/api/player/media/${asset.id}`,
        contentHash: asset.contentHash,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        mediaType: asset.mediaType,
        durationSec: asset.durationSec,
        widthPx: asset.widthPx,
        heightPx: asset.heightPx,
      };
    }
  }

  return NextResponse.json({
    playlistVersion,
    generatedAt: now.toISOString(),
    serverTime: now.toISOString(),
    nextPollSeconds: NEXT_POLL_SECONDS,
    loop: {
      slotCount: loop.slotCount,
      slotDurationSec: loop.slotDurationSec,
      loopDurationSec: loop.slotCount * loop.slotDurationSec,
      playsPerHourPerSlot: computePlaysPerHourPerSlot(loop.slotCount, loop.slotDurationSec),
    },
    // A slot with no media of its own carries the network's fallback so the
    // player never has to decide what to show on empty inventory.
    slots: slots.map((slot) => ({
      ...slot,
      fallbackMedia: slot.media ? null : fallbackMedia,
    })),
  });
}
