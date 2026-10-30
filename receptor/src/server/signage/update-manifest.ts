import "server-only";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Fingerprint of the player self-update manifest (served by Caddy from
 * /srv/player-updates, published only by the player project — Receptor only
 * reads it). The heartbeat response carries it as `updateManifestVersion`, so a
 * player fetches the manifest as soon as a release or canary list changes
 * instead of waiting for its 6-hour check (user decision 2026-10-30).
 *
 * Re-read only when the file's mtime changes; a missing or unreadable manifest
 * yields null and the field is left out.
 */
const manifestPath = () => path.join(process.env.PLAYER_UPDATES_DIR ?? "/srv/player-updates", "manifest.json");

const cache = globalThis as unknown as { manifestMtimeMs?: number; manifestVersion?: string | null };

export async function updateManifestVersion(): Promise<string | null> {
  try {
    const file = manifestPath();
    const { mtimeMs } = await stat(file);
    if (cache.manifestMtimeMs !== mtimeMs) {
      const bytes = await readFile(file);
      cache.manifestVersion = `sha256:${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;
      cache.manifestMtimeMs = mtimeMs;
    }
    return cache.manifestVersion ?? null;
  } catch {
    cache.manifestMtimeMs = undefined;
    return null;
  }
}
