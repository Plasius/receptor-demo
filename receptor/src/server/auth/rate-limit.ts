import "server-only";

/**
 * In-memory failure counter for the login form. Receptor runs as a single
 * Node process (systemd `receptor`), so a process-local map is enough; a
 * restart clears it, which only ever loosens the limit for a moment.
 *
 * Two keys per attempt: the e-mail (stops guessing one account's password
 * from many IPs) and the client IP (stops one IP spraying many accounts).
 */

type Bucket = { failures: number; windowStart: number; lockedUntil: number };

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 10_000;

export const LOGIN_LIMITS = { perEmail: 5, perIp: 20 } as const;

const buckets = new Map<string, Bucket>();

function bucket(key: string, now: number): Bucket {
  let b = buckets.get(key);
  if (!b || (now - b.windowStart > WINDOW_MS && b.lockedUntil <= now)) {
    b = { failures: 0, windowStart: now, lockedUntil: 0 };
    buckets.set(key, b);
    // A flood of distinct keys (random e-mails) must not grow the map forever.
    if (buckets.size > MAX_ENTRIES) {
      for (const [k, v] of buckets) {
        if (now - v.windowStart > WINDOW_MS && v.lockedUntil <= now) buckets.delete(k);
      }
      if (buckets.size > MAX_ENTRIES) buckets.delete(buckets.keys().next().value!);
    }
  }
  return b;
}

/** Seconds until the key may try again, or 0 if it is not locked. */
export function lockedForSec(key: string, now = Date.now()): number {
  const b = buckets.get(key);
  return b && b.lockedUntil > now ? Math.ceil((b.lockedUntil - now) / 1000) : 0;
}

export function recordFailure(key: string, limit: number, now = Date.now()): void {
  const b = bucket(key, now);
  b.failures += 1;
  if (b.failures >= limit) b.lockedUntil = now + LOCK_MS;
}

export function clearFailures(key: string): void {
  buckets.delete(key);
}

/** Test helper. */
export function resetRateLimits(): void {
  buckets.clear();
}
