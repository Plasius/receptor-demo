/**
 * Size rules for media: every file a screen plays is at most Full HD
 * (user decision 2026-10-31). Pure arithmetic, shared by the upload, the
 * playlist and the uniform copy job (server/signage/renditions.ts).
 */

export type Size = { widthPx: number; heightPx: number };

const portrait = (s: Size) => s.heightPx >= s.widthPx;

/** At most 1080×1920 in either orientation. Anything larger is refused at upload and never played. */
export function fitsFullHd(s: Size): boolean {
  return Math.max(s.widthPx, s.heightPx) <= 1920 && Math.min(s.widthPx, s.heightPx) <= 1080;
}

/**
 * The size of a video's uniform playback copy: Full HD in the master's own
 * orientation. Every video on a screen then has the same size (plus profile,
 * frame rate and audio layout — renditions.ts), so the screen's hardware
 * decoder keeps one configuration from slot to slot; the panel upscales.
 * Decided 2026-10-30 after two decoder failures at slot changes on the
 * Rockchip units.
 */
export function normalizedSize(master: Size): Size {
  return portrait(master) ? { widthPx: 1080, heightPx: 1920 } : { widthPx: 1920, heightPx: 1080 };
}
