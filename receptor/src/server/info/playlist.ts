import type { PlaylistSlot } from "@/server/signage/queries";
import { INFO_MEDIA_TYPE } from "./config";

/**
 * Adapts a resolved loop for a player that cannot render info screens (no
 * `info-v1` capability). Such a build treats an unknown mediaType as video and
 * would show black, so info items are taken out:
 *
 * - from a rotation, the info items are dropped and the rest keeps rotating;
 * - a slot left with nothing is left out, and the remaining slots are
 *   packed back to back (as unbooked slots are — nothing is filled in).
 *
 * `playlistVersion` is computed before this step, from the server-side loop,
 * so "playlist up to date" on Lejátszók means the same for old and new builds.
 */
export function withoutInfoScreens(slots: PlaylistSlot[]): PlaylistSlot[] {
  const kept = slots.flatMap((slot): PlaylistSlot[] => {
    const isInfo = slot.media?.mediaType === INFO_MEDIA_TYPE;
    const rotation = slot.mediaRotation.filter((m) => m.mediaType !== INFO_MEDIA_TYPE);
    if (!isInfo && rotation.length === slot.mediaRotation.length) return [slot];

    const remaining = rotation.length > 0 ? rotation : !isInfo && slot.media ? [slot.media] : [];
    if (remaining.length === 0) return [];
    return [
      {
        ...slot,
        media: isInfo ? remaining[0] : slot.media,
        mediaRotation: remaining.length > 1 ? remaining : [],
        mediaRotationLoops: remaining.length > 1 ? slot.mediaRotationLoops : 0,
      },
    ];
  });
  let offset = 0;
  return kept.map((slot) => {
    const packed = { ...slot, startOffsetSec: offset };
    offset += slot.durationSec;
    return packed;
  });
}
