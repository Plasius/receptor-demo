import "server-only";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
// @ts-expect-error -- ffprobe-static has no type definitions
import ffprobeStatic from "ffprobe-static";

// FFPROBE_PATH overrides the bundled binary, e.g. on Apple Silicon without
// Rosetta, where ffprobe-static's "arm64" build is actually x86_64.
const FFPROBE: string = process.env.FFPROBE_PATH || ffprobeStatic.path;

export type VideoProbeResult = {
  widthPx: number;
  heightPx: number;
  durationSec: number;
  /**
   * Az ffprobe által felismert konténer-formátum-alternatívák (pl. egy .mp4
   * fájl ffprobe szerint "mov,mp4,m4a,3gp,3g2,mj2" — ezért lista, nem egy
   * érték: az engedélyezett formátumokkal metszetet képezünk, nem
   * pontegyezést).
   */
  formats: string[];
  /** REQ-M4-06: a videó-stream kodekje, kisbetűsen (pl. "h264"). */
  codecName: string | null;
  /** REQ-M4-06: képkocka/mp, az r_frame_rate törtből számolva (pl. "30000/1001" -> 29.97). */
  fps: number | null;
  /** Whether the file carries an audio track (our screens play without sound, so it is stripped). */
  hasAudio: boolean;
};

/** "30000/1001" vagy "30/1" alakú ffprobe-tört stringet decimális fps-re alakít. */
function parseFrameRate(raw: string | undefined): number | null {
  if (!raw) return null;
  const [numRaw, denRaw] = raw.split("/");
  const num = Number(numRaw);
  const den = denRaw ? Number(denRaw) : 1;
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return num / den;
}

/**
 * A feltöltött videó ideiglenes fájlba írása, ffprobe-bal való elemzése,
 * majd AZONNALI törlése — a videófájlt magát sosem tároljuk tartósan,
 * kizárólag az elemzés eredményét adjuk vissza.
 */
export async function probeVideo(buffer: Buffer, originalFilename: string): Promise<VideoProbeResult> {
  const dir = await mkdtemp(path.join(tmpdir(), "receptor-creative-check-"));
  const ext = path.extname(originalFilename) || ".mp4";
  const tmpFile = path.join(dir, `upload${ext}`);

  try {
    await writeFile(tmpFile, buffer);

    const args = [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      tmpFile,
    ];

    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(FFPROBE, args);
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve(out);
        else reject(new Error(`ffprobe hiba (${code}): ${err.trim() || "ismeretlen hiba"}`));
      });
    });

    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string; format_name?: string };
      streams?: {
        codec_type?: string;
        width?: number;
        height?: number;
        codec_name?: string;
        r_frame_rate?: string;
        avg_frame_rate?: string;
      }[];
    };

    const videoStream = parsed.streams?.find((s) => s.codec_type === "video");
    if (!videoStream || !videoStream.width || !videoStream.height) {
      throw new Error("A fájlban nem található videó-stream, vagy nem olvasható a felbontása.");
    }
    const durationSec = parsed.format?.duration ? Math.round(Number(parsed.format.duration)) : 0;
    const fallbackExt = path.extname(originalFilename).replace(".", "");
    const formats = (parsed.format?.format_name ? parsed.format.format_name.split(",") : [fallbackExt])
      .map((f) => f.trim().toLowerCase())
      .filter(Boolean);
    const codecName = videoStream.codec_name?.trim().toLowerCase() ?? null;
    const fps = parseFrameRate(videoStream.r_frame_rate) ?? parseFrameRate(videoStream.avg_frame_rate);

    return {
      widthPx: videoStream.width,
      heightPx: videoStream.height,
      durationSec,
      formats,
      codecName,
      fps,
      hasAudio: parsed.streams?.some((s) => s.codec_type === "audio") ?? false,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
