import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { zipSync } from "fflate";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { readProofPhoto } from "@/server/proof-photos/drive";
import { buildProofDeck, mapLimit, type ExportProgress } from "@/server/proof-photos/pptx";
import { budapestDay } from "@/lib/budapest-time";
import { proofFileNames, proofFolderName } from "@/lib/proof-photos";

/**
 * The igazolókép ZIP and „Igazoló PPT” are built ahead of time and kept on disk
 * (user, 2026-12-09: downloading them took long, with no sign of progress).
 * Each file carries a fingerprint of everything it is made from (photos, sites,
 * addresses, campaign and network names, dates), so a deleted or retaken photo
 * makes it stale by itself. A campaign is pre-built as soon as every site has
 * its photo (on upload, and by the 10-minute sweep, which also catches a
 * campaign finished again after a photo was removed). A download that finds no
 * fresh file builds it there and then; the Kampányok buttons poll the status
 * route meanwhile and show „N/M kép”.
 *
 * Kept in storage/proof-photos/exports, which the daily storage backup already
 * leaves out (the photos themselves are on Google Drive). Removed 90 days after
 * the campaign ends.
 */

export type ExportKind = "zip" | "pptx";
export const EXPORT_KINDS: ExportKind[] = ["zip", "pptx"];

/** Bump when the ZIP or deck layout changes, so every kept file is rebuilt. */
const EXPORT_VERSION = 2; // 2: in-store logo (2026-12-11)
const KEEP_AFTER_END_MS = 90 * 24 * 60 * 60 * 1000;

function exportDir(): string {
  return path.join(process.env.STORAGE_ROOT ?? path.join(process.cwd(), "storage"), "proof-photos", "exports");
}

const fileOf = (campaignId: string, kind: ExportKind) => path.join(exportDir(), `${campaignId}.${kind}`);
const metaOf = (campaignId: string, kind: ExportKind) => `${fileOf(campaignId, kind)}.json`;

type Meta = { key: string; filename: string; builtAt: string };

type Job = { key: string; done: number; total: number; error: string | null; promise: Promise<void> };

/** Shared by route handlers, server actions and the scheduler (separate module copies in one process). */
const jobs: Map<string, Job> = ((globalThis as { __proofExportJobs?: Map<string, Job> }).__proofExportJobs ??= new Map());

const address = (l: { address: string | null; name: string }) => l.address ?? l.name;

async function loadCampaign(campaignId: string) {
  return prisma.campaign.findFirst({
    where: { id: campaignId, partnerId: null },
    include: {
      client: { select: { name: true } },
      network: { select: { name: true, slotCount: true, slotDurationSec: true } },
      screens: { select: { location: { select: { id: true, name: true, address: true } } } },
      proofPhotos: { select: { id: true, locationId: true, takenAt: true, mime: true, storagePath: true } },
    },
  });
}

/** What the export is made from, as one hash; plus whether every site has its photo. */
async function fingerprint(campaignId: string, kind: ExportKind) {
  const c = await loadCampaign(campaignId);
  if (!c) return null;
  const onAir = new Set(c.screens.map((s) => s.location.id));
  const photos = c.proofPhotos.filter((p) => onAir.has(p.locationId));
  const key = createHash("sha256")
    .update(
      JSON.stringify({
        v: EXPORT_VERSION,
        kind,
        title: c.title,
        client: c.client.name,
        start: c.startDate.toISOString(),
        end: c.endDate.toISOString(),
        network: c.network,
        sites: c.screens.map((s) => [s.location.id, address(s.location)]).sort(),
        photos: photos.map((p) => [p.id, p.locationId, p.takenAt.toISOString(), p.mime, p.storagePath]).sort(),
      }),
    )
    .digest("hex");
  return { key, photoCount: photos.length, complete: onAir.size > 0 && photos.length === onAir.size, endDate: c.endDate };
}

/** The client ZIP: one folder Client_Campaign/, each photo Client_Campaign_Address_Date.jpg. */
export async function buildProofZip(
  campaignId: string,
  onProgress: ExportProgress = () => {},
): Promise<{ buffer: Buffer; filename: string } | null> {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, partnerId: null },
    include: { client: true, screens: { select: { locationId: true } }, proofPhotos: { include: { location: true } } },
  });
  if (!campaign) return null;
  // Only the sites the campaign runs on now (a site taken off the campaign keeps its row, not its place here).
  const onAir = new Set(campaign.screens.map((s) => s.locationId));
  const photos = campaign.proofPhotos
    .filter((p) => onAir.has(p.locationId))
    .sort((a, b) => address(a.location).localeCompare(address(b.location), "hu"));
  if (photos.length === 0) return null;
  const folder = proofFolderName(campaign.client.name, campaign.title);
  const names = proofFileNames(
    campaign.client.name,
    campaign.title,
    photos.map((p) => ({
      address: address(p.location),
      day: budapestDay(p.takenAt).toISOString().slice(0, 10),
      ext: p.mime === "image/png" ? "png" : "jpg",
    })),
  );
  let read = 0;
  onProgress(0, photos.length);
  const bytes = await mapLimit(photos, 4, async (p) => {
    const b = new Uint8Array(await readProofPhoto(p));
    onProgress(++read, photos.length);
    return b;
  });
  const files: Record<string, [Uint8Array, { level: 0 }]> = {};
  photos.forEach((_, i) => (files[`${folder}/${names[i]}`] = [bytes[i], { level: 0 }]));
  return { buffer: Buffer.from(zipSync(files)), filename: `${folder}.zip` };
}

async function readMeta(campaignId: string, kind: ExportKind): Promise<Meta | null> {
  try {
    return JSON.parse(await readFile(metaOf(campaignId, kind), "utf8")) as Meta;
  } catch {
    return null;
  }
}

function startJob(campaignId: string, kind: ExportKind, key: string): Job {
  const job: Job = { key, done: 0, total: 0, error: null, promise: Promise.resolve() };
  const progress: ExportProgress = (done, total) => {
    job.done = done;
    job.total = total;
  };
  job.promise = (async () => {
    try {
      const built = kind === "zip" ? await buildProofZip(campaignId, progress) : await buildProofDeck(campaignId, new Date(), progress);
      if (!built) throw new Error(kind === "zip" ? "Ehhez a kampányhoz még nincs igazolókép." : "Nincs ilyen kampány.");
      await mkdir(exportDir(), { recursive: true });
      const tmp = `${fileOf(campaignId, kind)}.${process.pid}.tmp`;
      await writeFile(tmp, built.buffer);
      await rename(tmp, fileOf(campaignId, kind));
      const meta: Meta = { key, filename: built.filename, builtAt: new Date().toISOString() };
      await writeFile(metaOf(campaignId, kind), JSON.stringify(meta));
    } catch (e) {
      job.error = e instanceof Error ? e.message : String(e);
      logger.error({ err: e, campaignId, kind }, "igazolókép-export: készítés nem sikerült");
    } finally {
      // Keep a failed job a minute so the polling page can show its error, then let a retry start.
      setTimeout(() => {
        if (jobs.get(`${campaignId}:${kind}`) === job) jobs.delete(`${campaignId}:${kind}`);
      }, job.error ? 60_000 : 0);
    }
  })();
  jobs.set(`${campaignId}:${kind}`, job);
  return job;
}

export type ExportStatus =
  | { state: "ready" }
  | { state: "building"; done: number; total: number }
  | { state: "error"; error: string };

/** Where the export stands; starts building it when the kept file is missing or stale. */
export async function exportStatus(campaignId: string, kind: ExportKind): Promise<ExportStatus> {
  const fp = await fingerprint(campaignId, kind);
  if (!fp) return { state: "error", error: "Nincs ilyen kampány." };
  if (kind === "zip" && fp.photoCount === 0) return { state: "error", error: "Ehhez a kampányhoz még nincs igazolókép." };
  const meta = await readMeta(campaignId, kind);
  if (meta?.key === fp.key) return { state: "ready" };
  let job = jobs.get(`${campaignId}:${kind}`);
  if (job && job.key !== fp.key && !job.error) {
    // The photos changed while it was building: let it finish, then build again.
    await job.promise;
    job = jobs.get(`${campaignId}:${kind}`);
  }
  if (job?.error && job.key === fp.key) return { state: "error", error: job.error };
  if (!job || job.key !== fp.key) job = startJob(campaignId, kind, fp.key);
  return { state: "building", done: job.done, total: job.total };
}

/** The fresh export's bytes, building it first if needed (the download route). */
export async function exportFile(campaignId: string, kind: ExportKind): Promise<{ buffer: Buffer; filename: string } | { error: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const status = await exportStatus(campaignId, kind);
    if (status.state === "error") return { error: status.error };
    if (status.state === "building") {
      await jobs.get(`${campaignId}:${kind}`)?.promise;
      continue;
    }
    const meta = await readMeta(campaignId, kind);
    try {
      if (meta) return { buffer: await readFile(fileOf(campaignId, kind)), filename: meta.filename };
    } catch {
      // Removed between the check and the read: build again.
    }
  }
  return { error: "Az export nem készült el, próbáld újra." };
}

/** Builds both exports of a campaign whose every site has its photo (after an upload; never throws). */
export async function prebuildCampaignExports(campaignId: string): Promise<void> {
  try {
    const fp = await fingerprint(campaignId, "zip");
    if (!fp?.complete) return;
    for (const kind of EXPORT_KINDS) {
      const status = await exportStatus(campaignId, kind);
      if (status.state === "building") await jobs.get(`${campaignId}:${kind}`)?.promise;
    }
  } catch (e) {
    logger.error({ err: e, campaignId }, "igazolókép-export: előkészítés nem sikerült");
  }
}

/**
 * Every 10 minutes: pre-builds complete campaigns whose kept files are missing
 * or stale (one at a time, to keep memory low), and removes the files of
 * campaigns that ended over 90 days ago or no longer exist.
 */
export async function sweepProofExports(now = new Date()): Promise<void> {
  const keepFrom = new Date(now.getTime() - KEEP_AFTER_END_MS);
  const campaigns = await prisma.campaign.findMany({
    where: { partnerId: null, endDate: { gte: keepFrom }, proofPhotos: { some: {} } },
    select: { id: true },
  });
  const keep = new Set(campaigns.map((c) => c.id));
  for (const c of campaigns) await prebuildCampaignExports(c.id);

  let names: string[] = [];
  try {
    names = await readdir(exportDir());
  } catch {
    return;
  }
  for (const name of names) {
    const id = name.split(".")[0];
    if (!keep.has(id) && !jobs.has(`${id}:zip`) && !jobs.has(`${id}:pptx`)) await unlink(path.join(exportDir(), name)).catch(() => {});
  }
}
