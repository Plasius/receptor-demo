import "server-only";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";

/**
 * Uptime history from heartbeats alone: a device counts as up during a
 * 5-minute block if at least one heartbeat arrived in it (players beat every
 * ~60 s, so one missed beat never marks a block down). Seven days are kept.
 * Nothing here reads or writes device credentials.
 */
export const UPTIME_BUCKET_MS = 5 * 60_000;
export const UPTIME_DAYS = 7;
const HOUR_MS = 3_600_000;
const BUCKETS_PER_HOUR = HOUR_MS / UPTIME_BUCKET_MS;

export function bucketStartOf(instant: Date): Date {
  return new Date(Math.floor(instant.getTime() / UPTIME_BUCKET_MS) * UPTIME_BUCKET_MS);
}

/** Called on every heartbeat. Never throws: uptime history must not break a heartbeat. */
export async function recordHeartbeat(deviceId: string, now: Date): Promise<void> {
  const bucketStart = bucketStartOf(now);
  try {
    await prisma.deviceUptimeBucket.upsert({
      where: { deviceId_bucketStart: { deviceId, bucketStart } },
      create: { deviceId, bucketStart },
      update: {},
    });
  } catch (e) {
    logger.warn({ err: e, deviceId }, "uptime bucket write failed");
  }
}

/** Drops blocks older than the window (run hourly by the scheduler). */
export async function purgeUptimeHistory(now = new Date()): Promise<number> {
  const { count } = await prisma.deviceUptimeBucket.deleteMany({
    where: { bucketStart: { lt: new Date(now.getTime() - UPTIME_DAYS * 24 * HOUR_MS) } },
  });
  return count;
}

export type DeviceUptime = {
  deviceId: string;
  /** Last 24 hours in 5-minute blocks, oldest first (288): true = heartbeat, false = none, null = not tracked / not finished yet. */
  blocks: (boolean | null)[];
  /** One value per hour, oldest first: share of that hour's 5-minute blocks with a heartbeat (0–1), null before tracking began. */
  hours: (number | null)[];
  /** Up share over the tracked part of the window, 0–1; null if nothing tracked yet. */
  uptime: number | null;
};

export type UptimeHistory = {
  /** Start of the first hour column. */
  windowStart: Date;
  /** Start of the first 5-minute block of the 24-hour view (a whole hour, 23 hours before the current one). */
  dayStart: Date;
  /** When history begins (the feature's first recorded block, or the window start). */
  trackedFrom: Date;
  devices: DeviceUptime[];
};

/**
 * The last 7 days per device, as 168 hourly columns. Hours before history
 * existed (the feature is newer than the window) are null, not "down", so a
 * fresh install doesn't show a week of red.
 */
export async function getUptimeHistory(deviceIds: string[], now = new Date()): Promise<UptimeHistory> {
  const currentHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const windowStart = new Date(currentHour - (UPTIME_DAYS * 24 - 1) * HOUR_MS);

  const [rows, first] = await Promise.all([
    prisma.deviceUptimeBucket.findMany({
      where: { deviceId: { in: deviceIds }, bucketStart: { gte: windowStart } },
      select: { deviceId: true, bucketStart: true },
    }),
    prisma.deviceUptimeBucket.findFirst({ orderBy: { bucketStart: "asc" }, select: { bucketStart: true } }),
  ]);
  const trackedFrom = new Date(Math.max(windowStart.getTime(), first?.bucketStart.getTime() ?? now.getTime()));
  const nowBucket = bucketStartOf(now).getTime();

  const byDevice = new Map<string, Set<number>>();
  for (const r of rows) {
    const set = byDevice.get(r.deviceId) ?? new Set<number>();
    set.add(r.bucketStart.getTime());
    byDevice.set(r.deviceId, set);
  }

  const dayStart = new Date(currentHour - 23 * HOUR_MS);

  return {
    windowStart,
    dayStart,
    trackedFrom,
    devices: deviceIds.map((deviceId) => {
      const seen = byDevice.get(deviceId) ?? new Set<number>();
      const blocks = Array.from({ length: 24 * BUCKETS_PER_HOUR }, (_, i) => {
        const t = dayStart.getTime() + i * UPTIME_BUCKET_MS;
        if (t < trackedFrom.getTime() || t >= nowBucket) return null;
        return seen.has(t);
      });
      let upTotal = 0;
      let trackedTotal = 0;
      const hours = Array.from({ length: UPTIME_DAYS * 24 }, (_, h) => {
        const hourStart = windowStart.getTime() + h * HOUR_MS;
        let up = 0;
        let tracked = 0;
        for (let b = 0; b < BUCKETS_PER_HOUR; b++) {
          const t = hourStart + b * UPTIME_BUCKET_MS;
          // Only finished blocks inside the tracked period count (the current block may still get its beat).
          if (t < trackedFrom.getTime() || t >= nowBucket) continue;
          tracked++;
          if (seen.has(t)) up++;
        }
        upTotal += up;
        trackedTotal += tracked;
        return tracked === 0 ? null : up / tracked;
      });
      return { deviceId, blocks, hours, uptime: trackedTotal === 0 ? null : upTotal / trackedTotal };
    }),
  };
}
