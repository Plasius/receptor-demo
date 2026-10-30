/**
 * Which file a screen plays (master or rendition) and which renditions a
 * master needs — pure size arithmetic, shared by the playlist and the
 * rendition job (server/signage/renditions.ts).
 */

export type Size = { widthPx: number; heightPx: number };

const portrait = (s: Size) => s.heightPx >= s.widthPx;
const area = (s: Size) => s.widthPx * s.heightPx;

/**
 * The candidate a screen should play: the smallest one that still covers the
 * screen in both dimensions, else the largest available. Candidates in the
 * screen's own orientation win over rotated ones (a landscape file on a
 * portrait screen is a special case the player handles, not a default).
 */
export function pickForScreen<T extends Size>(candidates: T[], screen: Size): T {
  if (candidates.length === 0) throw new Error("pickForScreen: no candidates");
  const sameOrientation = candidates.filter((c) => portrait(c) === portrait(screen));
  const pool = sameOrientation.length > 0 ? sameOrientation : candidates;
  const covering = pool.filter((c) => c.widthPx >= screen.widthPx && c.heightPx >= screen.heightPx);
  if (covering.length > 0) return covering.reduce((a, b) => (area(b) < area(a) ? b : a));
  return pool.reduce((a, b) => (area(b) > area(a) ? b : a));
}

/**
 * Whether a screen size deserves its own rendition of a master: strictly
 * smaller, same orientation and the same aspect ratio (within 1%), so a
 * plain scale never crops or distorts the creative.
 */
export function needsRendition(master: Size, target: Size): boolean {
  if (portrait(master) !== portrait(target)) return false;
  if (target.widthPx >= master.widthPx || target.heightPx >= master.heightPx) return false;
  const ratio = (s: Size) => s.widthPx / s.heightPx;
  return Math.abs(ratio(master) - ratio(target)) / ratio(master) < 0.01;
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
