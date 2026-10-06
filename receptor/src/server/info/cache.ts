import "server-only";
import { logger } from "@/server/logger";

/**
 * The central cache in front of the info-screen data providers. Every screen
 * asks Receptor, never the provider, so provider traffic is one request per
 * key per TTL no matter how many screens are on air (free-tier limits).
 *
 * - Concurrent misses for a key share one in-flight request.
 * - A failed refresh keeps serving the last good value for up to `maxStaleMs`,
 *   so a provider hiccup doesn't blank a panel; after that the panel is null.
 */
type Entry<T> = { value: T; fetchedAt: number };

const globalForInfoCache = globalThis as unknown as {
  infoCache?: Map<string, Entry<unknown>>;
  infoInFlight?: Map<string, Promise<unknown>>;
};
const store = (globalForInfoCache.infoCache ??= new Map());
const inFlight = (globalForInfoCache.infoInFlight ??= new Map());

export async function cached<T>(
  key: string,
  ttlMs: number,
  maxStaleMs: number,
  fetcher: () => Promise<T>,
  now: number = Date.now(),
): Promise<T | null> {
  const hit = store.get(key) as Entry<T> | undefined;
  if (hit && now - hit.fetchedAt < ttlMs) return hit.value;

  let pending = inFlight.get(key) as Promise<T> | undefined;
  if (!pending) {
    pending = fetcher();
    inFlight.set(key, pending);
  }
  try {
    const value = await pending;
    store.set(key, { value, fetchedAt: Date.now() });
    return value;
  } catch (e) {
    logger.warn({ key, err: e instanceof Error ? e.message : String(e) }, "info provider refresh failed");
    return hit && now - hit.fetchedAt < maxStaleMs ? hit.value : null;
  } finally {
    inFlight.delete(key);
  }
}

/** For tests. */
export function clearInfoCache(): void {
  store.clear();
  inFlight.clear();
}

export async function fetchJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) throw new Error(`${new URL(url).host} → HTTP ${res.status}`);
  return res.json();
}
