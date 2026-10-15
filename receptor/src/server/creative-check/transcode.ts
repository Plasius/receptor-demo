import "server-only";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { VideoProbeResult } from "./ffprobe";

/**
 * Makes an uploaded video playable on our screens without asking the client
 * to redo it:
 *
 * - not H.264 (e.g. H.265/HEVC, ProRes, VP9) → re-encoded to H.264 High,
 *   yuv420p, constant 25 or 30 fps, same resolution, within the spec bitrate;
 * - H.264 with an audio track → the audio is dropped (stream copy, seconds);
 * - H.264 without audio → left untouched.
 *
 * Uses the system ffmpeg (FFMPEG_PATH to override). The players never decode
 * anything but H.264, so a decoder the panel may lack can't black a slot.
 */

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

export type NormalizeResult = {
  buffer: Buffer;
  changed: "transcoded" | "audio_removed" | null;
  /** Set when the file needed converting but this server has no ffmpeg: it is stored as uploaded. */
  skipped?: "ffmpeg_missing";
};

export class FfmpegMissingError extends Error {}

/** Target frame rate: 25 stays 25 (PAL material), everything else becomes 30. */
export function targetFps(fps: number | null): 25 | 30 {
  return fps !== null && Math.abs(fps - 25) < 1 ? 25 : 30;
}

/** Bitrate ceiling from the spec: Full HD 12 Mbit/s, 4K 35 Mbit/s. */
export function maxBitrate(probe: Pick<VideoProbeResult, "widthPx" | "heightPx">): string {
  return Math.max(probe.widthPx, probe.heightPx) > 1920 ? "35M" : "12M";
}

export function ffmpegArgs(probe: VideoProbeResult, input: string, output: string): string[] | null {
  const isH264 = probe.codecName === "h264";
  if (isH264 && !probe.hasAudio) return null;
  if (isH264) return ["-y", "-i", input, "-map", "0:v:0", "-c:v", "copy", "-an", "-movflags", "+faststart", output];

  const rate = maxBitrate(probe);
  return [
    "-y",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-an",
    "-vf",
    `fps=${targetFps(probe.fps)}`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "18",
    "-maxrate",
    rate,
    "-bufsize",
    `${parseInt(rate, 10) * 2}M`,
    "-movflags",
    "+faststart",
    output,
  ];
}

export async function normalizeVideo(buffer: Buffer, originalFilename: string, probe: VideoProbeResult): Promise<NormalizeResult> {
  const dir = await mkdtemp(path.join(tmpdir(), "receptor-transcode-"));
  const input = path.join(dir, `in${path.extname(originalFilename) || ".mp4"}`);
  const output = path.join(dir, "out.mp4");
  const args = ffmpegArgs(probe, input, output);
  if (!args) {
    await rm(dir, { recursive: true, force: true });
    return { buffer, changed: null };
  }

  try {
    await writeFile(input, buffer);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", ...args]);
      let err = "";
      child.stderr.on("data", (c) => (err += c));
      child.on("error", (e) =>
        reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new FfmpegMissingError(e.message) : e),
      );
      child.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`Átkódolási hiba (${code}): ${err.trim().slice(-300) || "ismeretlen"}`)),
      );
    });
    return { buffer: await readFile(output), changed: probe.codecName === "h264" ? "audio_removed" : "transcoded" };
  } catch (e) {
    // Without ffmpeg the upload still succeeds, as before this conversion
    // existed; the operator is told the file was kept as it came.
    if (e instanceof FfmpegMissingError) return { buffer, changed: null, skipped: "ffmpeg_missing" };
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
