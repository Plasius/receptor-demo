import "server-only";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma } from "@/server/db/client";
import { saveFile } from "@/server/storage/adapter";
import { logger } from "@/server/logger";
import { enqueueJob } from "@/server/jobs/queue";
import { targetFps } from "@/server/creative-check/transcode";
import { needsRendition, type Size } from "@/server/signage/rendition-pick";

/**
 * Per-screen renditions: every screen gets a file matching its own
 * resolution (Device.resolutionWidth × resolutionHeight), so a Full HD
 * screen never downloads and downscales a 4K master.
 *
 * The master (the uploaded MediaAsset) is one candidate; MediaRendition rows
 * are the others. Renditions are only ever made *smaller* than the master —
 * upscaling adds bytes, not detail — so a screen larger than every candidate
 * simply gets the largest one.
 */

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

/** H.264 bitrate ceiling from the creative spec: Full HD 12 Mbit/s, UHD 35 Mbit/s. */
function maxRate(target: Size): string {
  return Math.max(target.widthPx, target.heightPx) > 1920 ? "35M" : "12M";
}

export function renditionArgs(
  kind: "video" | "image",
  input: string,
  output: string,
  target: Size,
  fps: number | null,
): string[] {
  const scale = `scale=${target.widthPx}:${target.heightPx}:flags=lanczos`;
  if (kind === "image") return ["-y", "-i", input, "-vf", scale, "-frames:v", "1", output];
  const rate = maxRate(target);
  return [
    "-y",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-an",
    "-vf",
    `${scale},fps=${targetFps(fps)}`,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "19",
    "-maxrate",
    rate,
    "-bufsize",
    `${parseInt(rate, 10) * 2}M`,
    "-movflags",
    "+faststart",
    output,
  ];
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", ...args]);
    let err = "";
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg (${code}): ${err.trim().slice(-300) || "ismeretlen hiba"}`)),
    );
  });
}

/** The distinct screen sizes of active devices — what renditions are made for. */
export async function activeScreenSizes(): Promise<Size[]> {
  const rows = await prisma.device.groupBy({
    by: ["resolutionWidth", "resolutionHeight"],
    where: { active: true },
  });
  return rows.map((r) => ({ widthPx: r.resolutionWidth, heightPx: r.resolutionHeight }));
}

/**
 * Creates every missing rendition: for each video/image master, one per
 * active screen size it is larger than. Idempotent — run after an upload,
 * after a device's resolution changes, and hourly as a catch-up. Without
 * ffmpeg it does nothing and screens keep getting the master.
 */
export async function ensureRenditions(onlyAssetId?: string): Promise<{ created: number; failed: number }> {
  const sizes = await activeScreenSizes();
  const assets = await prisma.mediaAsset.findMany({
    where: { mediaType: { in: ["video", "image"] }, ...(onlyAssetId ? { id: onlyAssetId } : {}) },
    include: { renditions: { select: { widthPx: true, heightPx: true } } },
  });

  let created = 0;
  let failed = 0;
  for (const asset of assets) {
    const kind = asset.mediaType as "video" | "image";
    for (const target of sizes) {
      if (!needsRendition(asset, target)) continue;
      if (asset.renditions.some((r) => r.widthPx === target.widthPx && r.heightPx === target.heightPx)) continue;

      const dir = await mkdtemp(path.join(tmpdir(), "receptor-rendition-"));
      const ext = kind === "video" ? ".mp4" : path.extname(asset.storagePath) || ".png";
      const output = path.join(dir, `out${ext}`);
      try {
        await runFfmpeg(renditionArgs(kind, asset.storagePath, output, target, asset.fps));
        const buffer = await readFile(output);
        const { storagePath, contentHash } = await saveFile(
          "media",
          buffer,
          `${asset.filename}-${target.widthPx}x${target.heightPx}${ext}`,
        );
        await prisma.mediaRendition.create({
          data: {
            mediaAssetId: asset.id,
            widthPx: target.widthPx,
            heightPx: target.heightPx,
            contentHash,
            mimeType: kind === "video" ? "video/mp4" : asset.mimeType,
            sizeBytes: buffer.length,
            storagePath,
            codecName: kind === "video" ? "h264" : null,
            fps: kind === "video" ? targetFps(asset.fps) : null,
          },
        });
        created += 1;
        logger.info(
          { mediaAssetId: asset.id, size: `${target.widthPx}x${target.heightPx}`, bytes: buffer.length },
          "rendition created",
        );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
          logger.warn("ffmpeg not installed: renditions skipped, screens get the master file");
          return { created, failed };
        }
        failed += 1;
        logger.error({ mediaAssetId: asset.id, err: e instanceof Error ? e.message : String(e) }, "rendition failed");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
  return { created, failed };
}

/**
 * Queues a rendition run (one asset, or all) unless an identical one is
 * already waiting — uploads, device edits and the hourly cron all call this.
 */
export async function enqueueRenditionJob(mediaAssetId?: string): Promise<void> {
  const payloadJson = JSON.stringify(mediaAssetId ? { mediaAssetId } : {});
  const waiting = await prisma.job.findFirst({ where: { type: "media_renditions", status: "pending", payloadJson } });
  if (!waiting) await enqueueJob("media_renditions", mediaAssetId ? { mediaAssetId } : {});
}
