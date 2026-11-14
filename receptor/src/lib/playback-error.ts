/**
 * A screen's playback error counts as a problem only once the player has kept reporting it
 * for this long (user, 2026-11-14). The player clears the error after a clean hour, so a
 * single short stall (e.g. DEMO-02-1, one 10 s slot on 14 Nov) never reaches it; a screen
 * that keeps failing does. The 5 % hourly alert stays the main signal for failed plays.
 */
export const PERSISTENT_PLAYBACK_ERROR_MS = 2 * 60 * 60 * 1000;

export function isPersistentPlaybackError(since: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!since) return false;
  return now.getTime() - new Date(since).getTime() >= PERSISTENT_PLAYBACK_ERROR_MS;
}
