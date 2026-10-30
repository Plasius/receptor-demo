import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { needsRendition, pickForScreen } from "@/server/signage/rendition-pick";
import { saveFile } from "@/server/storage/adapter";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

const FHD = { widthPx: 1080, heightPx: 1920 };
const UHD = { widthPx: 2160, heightPx: 3840 };

describe("pickForScreen", () => {
  it("picks the smallest file that still covers the screen", () => {
    expect(pickForScreen([UHD, FHD], FHD)).toBe(FHD);
    expect(pickForScreen([UHD, FHD], UHD)).toBe(UHD);
  });

  it("falls back to the largest file when nothing covers the screen", () => {
    expect(pickForScreen([FHD], UHD)).toBe(FHD);
    const small = { widthPx: 540, heightPx: 960 };
    expect(pickForScreen([small, FHD], UHD)).toBe(FHD);
  });

  it("prefers the screen's own orientation", () => {
    const landscape = { widthPx: 3840, heightPx: 2160 };
    expect(pickForScreen([landscape, FHD], FHD)).toBe(FHD);
    expect(pickForScreen([landscape], FHD)).toBe(landscape);
  });
});

describe("needsRendition", () => {
  it("only for smaller screens of the same shape", () => {
    expect(needsRendition(UHD, FHD)).toBe(true);
    expect(needsRendition(FHD, UHD)).toBe(false); // never upscale
    expect(needsRendition(UHD, UHD)).toBe(false);
    expect(needsRendition(UHD, { widthPx: 1920, heightPx: 1080 })).toBe(false); // other orientation
    expect(needsRendition(UHD, { widthPx: 1080, heightPx: 1350 })).toBe(false); // other aspect ratio
  });
});

const ffmpeg = process.env.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg";
const hasFfmpeg = (() => {
  try {
    execFileSync(ffmpeg, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasFfmpeg)("ensureRenditions (real ffmpeg)", () => {
  it("makes one uniform playback copy per video — Full HD, High@4.1, 30 fps, stereo AAC (silent if none) — once", async () => {
    process.env.FFMPEG_PATH = ffmpeg;
    const { ensureRenditions } = await import("@/server/signage/renditions");
    const { mediaSourceForScreen } = await import("@/server/signage/queries");

    // A 1 s, 25 fps, 216×384 clip without audio — different from the uniform format in every respect.
    const src = `/tmp/receptor-rendition-src-${Date.now()}.mp4`;
    execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=216x384:rate=25", "-t", "1", "-pix_fmt", "yuv420p", src]);
    const { storagePath, contentHash } = await saveFile("media", readFileSync(src), "src.mp4");
    const asset = await prisma.mediaAsset.create({
      data: {
        filename: "Tavaszi_akcio_v2.mp4",
        contentHash,
        mimeType: "video/mp4",
        sizeBytes: 1,
        storagePath,
        mediaType: "video",
        durationSec: 1,
        widthPx: 216,
        heightPx: 384,
        fps: 25,
        hasAudio: false,
      },
    });
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
    await prisma.device.update({ where: { id: device.id }, data: { resolutionWidth: 2160, resolutionHeight: 3840 } });

    expect(await ensureRenditions(asset.id)).toEqual({ created: 1, failed: 0 });
    const r = await prisma.mediaRendition.findFirstOrThrow({ where: { mediaAssetId: asset.id } });
    expect(r).toMatchObject({ widthPx: 1080, heightPx: 1920, normalized: true, fps: 30, mimeType: "video/mp4" });

    const ffprobe = ffmpeg.replace(/ffmpeg$/, "ffprobe");
    const probe = (stream: string, entries: string) =>
      execFileSync(ffprobe, ["-v", "error", "-select_streams", stream, "-show_entries", `stream=${entries}`, "-of", "csv=p=0", r.storagePath])
        .toString()
        .trim();
    expect(probe("v:0", "codec_name,profile,width,height,level,r_frame_rate")).toBe("h264,High,1080,1920,41,30/1");
    expect(probe("a:0", "codec_name,sample_rate,channels")).toBe("aac,48000,2");

    // The screen plays the uniform copy; the creative keeps its own name and id in the system.
    const withRenditions = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id }, include: { renditions: true } });
    expect(mediaSourceForScreen(withRenditions, { widthPx: 2160, heightPx: 3840 }).id).toBe(r.id);
    expect(withRenditions.filename).toBe("Tavaszi_akcio_v2.mp4");

    // Idempotent: a second run finds nothing missing.
    expect(await ensureRenditions(asset.id)).toEqual({ created: 0, failed: 0 });
  });
});
