import "server-only";
import { copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A player's log, uploaded when an operator asks (heartbeat `uploadLog`). Only
 * the latest per device is served; every upload is also kept as a dated copy in `archive/` for
 * 90 days, as evidence for outage verdicts (the screen overwrites its own log in ~5 days).
 */
export const PLAYER_LOG_ARCHIVE_DAYS = 90;
const archiveDir = () => path.join(dir(), "archive");
export const PLAYER_LOG_MAX_BYTES = 2 * 1024 * 1024;
export const LOG_REQUEST_TTL_MS = 10 * 60 * 1000;

const dir = () => path.join(process.env.STORAGE_ROOT ?? path.join(process.cwd(), "storage"), "player-logs");
const file = (deviceId: string) => path.join(dir(), `${deviceId}.log.gz`);

export function looksLikeGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** The request id to hand to the device, or null when nothing is pending or it has aged out. */
export function pendingLogRequestId(
  device: { logRequestId: string | null; logRequestedAt: Date | null },
  now: Date = new Date(),
): string | null {
  if (!device.logRequestId || !device.logRequestedAt) return null;
  if (now.getTime() - device.logRequestedAt.getTime() > LOG_REQUEST_TTL_MS) return null;
  return device.logRequestId;
}

export async function savePlayerLog(deviceId: string, bytes: Buffer): Promise<void> {
  await mkdir(dir(), { recursive: true });
  const tmp = `${file(deviceId)}.tmp`;
  await writeFile(tmp, bytes, { mode: 0o600 });
  await rename(tmp, file(deviceId));
  await mkdir(archiveDir(), { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  await copyFile(file(deviceId), path.join(archiveDir(), `${deviceId}-${stamp}.log.gz`));
}

/** Drops archived logs older than 90 days (hourly purge). */
export async function purgePlayerLogArchive(now = new Date()): Promise<void> {
  let names: string[];
  try {
    names = await readdir(archiveDir());
  } catch {
    return;
  }
  const before = now.getTime() - PLAYER_LOG_ARCHIVE_DAYS * 86400_000;
  for (const name of names) {
    const p = path.join(archiveDir(), name);
    if ((await stat(p)).mtimeMs < before) await unlink(p);
  }
}

export async function readPlayerLog(deviceId: string): Promise<Buffer | null> {
  try {
    return await readFile(file(deviceId));
  } catch {
    return null;
  }
}
