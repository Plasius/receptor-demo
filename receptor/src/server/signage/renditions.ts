import "server-only";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma } from "@/server/db/client";
import { saveFile } from "@/server/storage/adapter";
import { logger } from "@/server/logger";
import { enqueueJob } from "@/server/jobs/queue";
import { setPriority } from "node:os";
import { normalizedSize, type Size } from "@/server/signage/rendition-pick";

/**
 * Every video plays as one uniform Full HD copy, made in the background after
 * upload (normalizedArgs below). Until it exists, or if making it fails, the
 * screen gets the master, which is itself at most Full HD (media-upload.ts).
 * Images play as uploaded.
 */

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

/**
 * ffmpeg arguments for a video's uniform playback copy (normalizedSize):
 * letterboxed to exactly that size, constant 30 fps, H.264 High@4.1, a
 * keyframe every 2 s, and always a stereo 48 kHz AAC track — silent when the
 * master has none — so consecutive slots never switch decoder configuration.
 */
export function normalizedArgs(input: string, output: string, size: Size, hasAudio: boolean): string[] {
  const { widthPx: w, heightPx: h } = size;
  const vf = `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30`;
  return [
    "-y",
    "-i",
    input,
    ...(hasAudio ? [] : ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]),
    "-map",
    "0:v:0",
    "-map",
    hasAudio ? "0:a:0" : "1:a:0",
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-profile:v",
    "high",
    "-level:v",
    "4.1",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "19",
    "-maxrate",
    "12M",
    "-bufsize",
    "24M",
    "-g",
    "60",
    "-keyint_min",
    "60",
    "-sc_threshold",
    "0",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ac",
    "2",
    "-ar",
    "48000",
    "-shortest",
    "-movflags",
    "+faststart",
    output,
  ];
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", ...args]);
    // Encoding runs inside the production server: keep it out of the way of web requests and heartbeats.
    if (child.pid) {
      try {
        setPriority(child.pid, 19);
      } catch {
        /* not permitted: run at normal priority */
      }
    }
    let err = "";
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg (${code}): ${err.trim().slice(-300) || "ismeretlen hiba"}`)),
    );
  });
}

/**
 * Creates every missing uniform copy. Idempotent: a video that has one is
 * skipped, so an existing copy is never re-encoded and its id and bytes never
 * change. Run after an upload and hourly as a catch-up. Without ffmpeg it does
 * nothing and screens keep getting the master.
 */
export async function ensureRenditions(onlyAssetId?: string): Promise<{ created: number; failed: number }> {
  const assets = await prisma.mediaAsset.findMany({
    where: { mediaType: "video", ...(onlyAssetId ? { id: onlyAssetId } : {}) },
    include: { renditions: { select: { normalized: true } } },
  });

  let created = 0;
  let failed = 0;
  for (const asset of assets) {
    if (asset.renditions.some((r) => r.normalized)) continue;
    const size = normalizedSize(asset);
    const dir = await mkdtemp(path.join(tmpdir(), "receptor-rendition-"));
    const output = path.join(dir, "out.mp4");
    try {
      await runFfmpeg(normalizedArgs(asset.storagePath, output, size, asset.hasAudio));
      const buffer = await readFile(output);
      const { storagePath, contentHash } = await saveFile("media", buffer, `${asset.filename}-egyseges.mp4`);
      await prisma.mediaRendition.create({
        data: {
          mediaAssetId: asset.id,
          widthPx: size.widthPx,
          heightPx: size.heightPx,
          contentHash,
          mimeType: "video/mp4",
          sizeBytes: buffer.length,
          storagePath,
          codecName: "h264",
          fps: 30,
          normalized: true,
        },
      });
      created += 1;
      logger.info({ mediaAssetId: asset.id, bytes: buffer.length }, "uniform playback copy created");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        logger.warn("ffmpeg not installed: renditions skipped, screens get the master file");
        return { created, failed };
      }
      failed += 1;
      logger.error({ mediaAssetId: asset.id, err: e instanceof Error ? e.message : String(e) }, "uniform copy failed");
    } finally {
      await rm(dir, { recursive: true, force: true });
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
