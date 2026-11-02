import "server-only";
import { spawn } from "node:child_process";
import { unlink } from "node:fs/promises";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { readStoredFile } from "@/server/storage/adapter";
import { budapestDay } from "@/lib/budapest-time";
import { proofFileNames, proofFolderName } from "@/lib/proof-photos";

/**
 * Igazolóképek live on Google Drive, not on the VPS (user, 2026-11-02): every
 * photo is copied within minutes to the Drive folder of the off-site backups'
 * account, already in the folder and name the client gets
 * (Client_Campaign/Client_Campaign_Address_Date.jpg), and the VPS copy is
 * removed a week later. Older photos are read back from Drive.
 *
 * Through rclone (the same Google authorisation as deploy/offsite-backup.sh,
 * limited to files it created). Configured only where PROOF_PHOTO_DRIVE is set
 * (production .env, e.g. "receptor-gdrive:receptor-igazolokepek", with
 * RCLONE_CONFIG pointing at a config the receptor user can write); never on
 * staging, whose database is a copy of production's.
 */

/** How long the VPS keeps a photo after it reached Drive. */
const LOCAL_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export function driveRemote(): string | null {
  if (process.env.RECEPTOR_ENV === "staging") return null;
  return process.env.PROOF_PHOTO_DRIVE?.trim() || null;
}

function rclone(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.RCLONE_PATH ?? "rclone", ["--stats", "0", ...args]);
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`rclone ${args[0]} ${code}: ${err.slice(0, 500)}`)),
    );
  });
}

/** The photo's bytes: from the VPS while it is there, from Drive after. */
export async function readProofPhoto(photo: {
  storagePath: string;
  drivePath: string | null;
  localRemovedAt: Date | null;
}): Promise<Buffer> {
  if (!photo.localRemovedAt) return readStoredFile(photo.storagePath);
  const remote = driveRemote();
  if (!remote || !photo.drivePath) throw new Error("A kép csak a Google Drive-on van, és a Drive nincs beállítva.");
  return rclone(["cat", `${remote}/${photo.drivePath}`]);
}

/** Removes a replaced or deleted photo from Drive (best effort; logged on failure). */
export async function removeFromDrive(drivePath: string | null): Promise<void> {
  const remote = driveRemote();
  if (!remote || !drivePath) return;
  await rclone(["deletefile", `${remote}/${drivePath}`]).catch((e) =>
    logger.error({ err: e, drivePath }, "igazolókép: törlés a Drive-ról nem sikerült"),
  );
}

/** Where a photo goes on Drive: the same folder and name as in the client ZIP. */
async function drivePathFor(photoId: string): Promise<string | null> {
  const photo = await prisma.campaignProofPhoto.findUnique({
    where: { id: photoId },
    include: { campaign: { include: { client: true, proofPhotos: { include: { location: true } } } } },
  });
  if (!photo) return null;
  const c = photo.campaign;
  const address = (l: { address: string | null; name: string }) => l.address ?? l.name;
  const siblings = [...c.proofPhotos].sort(
    (a, b) => address(a.location).localeCompare(address(b.location), "hu") || a.id.localeCompare(b.id),
  );
  const names = proofFileNames(
    c.client.name,
    c.title,
    siblings.map((p) => ({
      address: address(p.location),
      day: budapestDay(p.takenAt).toISOString().slice(0, 10),
      ext: p.mime === "image/png" ? "png" : "jpg",
    })),
  );
  return `${proofFolderName(c.client.name, c.title)}/${names[siblings.findIndex((p) => p.id === photoId)]}`;
}

/**
 * Scheduled every 10 minutes: copies photos not yet on Drive, then removes the
 * VPS copy of photos that have been on Drive for a week.
 */
export async function syncProofPhotosToDrive(now = new Date()): Promise<void> {
  const remote = driveRemote();
  if (!remote) return;

  const pending = await prisma.campaignProofPhoto.findMany({ where: { driveUploadedAt: null }, take: 50 });
  for (const photo of pending) {
    try {
      const drivePath = await drivePathFor(photo.id);
      if (!drivePath) continue;
      await rclone(["copyto", photo.storagePath, `${remote}/${drivePath}`]);
      await prisma.campaignProofPhoto.update({ where: { id: photo.id }, data: { drivePath, driveUploadedAt: new Date() } });
    } catch (e) {
      logger.error({ err: e, photoId: photo.id }, "igazolókép: feltöltés a Drive-ra nem sikerült");
    }
  }

  const old = await prisma.campaignProofPhoto.findMany({
    where: { localRemovedAt: null, driveUploadedAt: { lt: new Date(now.getTime() - LOCAL_KEEP_MS) } },
  });
  for (const photo of old) {
    // Files are named by content hash: keep one another row still reads locally.
    const shared = await prisma.campaignProofPhoto.count({
      where: { storagePath: photo.storagePath, localRemovedAt: null, id: { not: photo.id } },
    });
    if (shared === 0) await unlink(photo.storagePath).catch(() => {});
    await prisma.campaignProofPhoto.update({ where: { id: photo.id }, data: { localRemovedAt: now } });
  }
}
