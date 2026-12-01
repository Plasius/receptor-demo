import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { writeAuditLog } from "@/server/audit/log";

/**
 * Per boot, how long the screen took to reach us (user, 2026-12-01). After a power loss this tells
 * whether the site's router was booting too (the site's power) or already up (only the screen was
 * unplugged/switched off). Calibration (player logs): after the nightly restart, with the router up,
 * the playlist sync ran ~5 s after the app started; at two site power cuts the first contact came
 * 66 s (Alma utca, 5 Nov) and 92 s (Dió utca 49, 10 Nov) after the app started. The app itself
 * starts some seconds after boot, so the cut-offs below leave a grey zone in between — recheck them
 * against the nightly restarts' values once a week of rows exists.
 */
export const FAST_CONTACT_SEC = 60;
export const SLOW_CONTACT_SEC = 100;
/** Only a heartbeat this soon after boot can be the first one. */
const FIRST_HEARTBEAT_WITHIN_SEC = 600;
/** Two boot estimates closer than this are the same boot (request time jitter). */
const SAME_BOOT_MS = 3 * 60_000;

export async function recordBootContact(deviceId: string, uptimeSec: number | undefined, now: Date): Promise<void> {
  if (uptimeSec === undefined || uptimeSec < 0 || uptimeSec > FIRST_HEARTBEAT_WITHIN_SEC) return;
  const bootAt = new Date(now.getTime() - uptimeSec * 1000);
  try {
    const known = await prisma.deviceBoot.findFirst({
      where: { deviceId, bootAt: { gte: new Date(bootAt.getTime() - SAME_BOOT_MS), lte: new Date(bootAt.getTime() + SAME_BOOT_MS) } },
      select: { id: true },
    });
    if (!known) await prisma.deviceBoot.create({ data: { deviceId, bootAt, firstContactSec: Math.round(uptimeSec) } });
  } catch (e) {
    logger.warn({ err: e, deviceId }, "boot-contact: mentési hiba");
  }
}

/** Was the router up when this screen booted? null = no measurement or in the grey zone. */
export function routerWasUp(firstContactSec: number | null | undefined): boolean | null {
  if (firstContactSec === null || firstContactSec === undefined) return null;
  if (firstContactSec <= FAST_CONTACT_SEC) return true;
  if (firstContactSec >= SLOW_CONTACT_SEC) return false;
  return null;
}

/** A power loss at least this long gets its log requested automatically, as evidence. */
export const AUTO_LOG_AFTER_SILENT_MIN = 60;

/**
 * After a power loss of an hour or more (a `power_loss` and the next `boot` in the same report),
 * ask the screen for its log before it is overwritten (~5 days). Never replaces a pending
 * request. Audited without a user.
 */
export async function requestLogAfterPowerLoss(
  device: { id: string; logRequestId: string | null; logRequestedAt: Date | null },
  events: { type: string; at: string }[] | undefined,
  now: Date,
): Promise<boolean> {
  const sorted = [...(events ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const long = sorted.some((e, i) => {
    if (e.type !== "power_loss") return false;
    const boot = sorted.slice(i + 1).find((x) => x.type === "boot");
    return !!boot && Date.parse(boot.at) - Date.parse(e.at) >= AUTO_LOG_AFTER_SILENT_MIN * 60_000;
  });
  if (!long) return false;
  if (device.logRequestId && device.logRequestedAt && now.getTime() - device.logRequestedAt.getTime() < 10 * 60_000) return false;
  await prisma.device.update({ where: { id: device.id }, data: { logRequestId: randomUUID(), logRequestedAt: now } });
  await writeAuditLog({
    userId: null,
    action: "update",
    entityType: "Device",
    entityId: device.id,
    changes: { naploKeres: { old: null, new: "automatikus, áramszünet után" } },
  });
  return true;
}

/** 90 days, like the tamper log. */
export async function purgeDeviceBoots(now = new Date()): Promise<void> {
  await prisma.deviceBoot.deleteMany({ where: { bootAt: { lt: new Date(now.getTime() - 90 * 86400_000) } } });
}
