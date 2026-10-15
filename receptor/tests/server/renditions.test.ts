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
  it("encodes a smaller H.264 copy for a smaller active screen, once", async () => {
    process.env.FFMPEG_PATH = ffmpeg;
    const { ensureRenditions } = await import("@/server/signage/renditions");

    // A tiny 216×384 portrait clip stands in for a 4K master; the screen is 108×192.
    const src = `/tmp/receptor-rendition-src-${Date.now()}.mp4`;
    execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=216x384:rate=25", "-t", "1", "-pix_fmt", "yuv420p", src]);
    const { storagePath, contentHash } = await saveFile("media", readFileSync(src), "src.mp4");
    const asset = await prisma.mediaAsset.create({
      data: {
        filename: "rendition-src.mp4",
        contentHash,
        mimeType: "video/mp4",
        sizeBytes: 1,
        storagePath,
        mediaType: "video",
        durationSec: 1,
        widthPx: 216,
        heightPx: 384,
        fps: 25,
      },
    });
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
    await prisma.device.update({ where: { id: device.id }, data: { resolutionWidth: 108, resolutionHeight: 192 } });

    expect(await ensureRenditions(asset.id)).toEqual({ created: 1, failed: 0 });
    const r = await prisma.mediaRendition.findFirstOrThrow({ where: { mediaAssetId: asset.id } });
    expect(r).toMatchObject({ widthPx: 108, heightPx: 192, codecName: "h264", fps: 25, mimeType: "video/mp4" });
    const probe = execFileSync(ffmpeg.replace(/ffmpeg$/, "ffprobe"), [
      "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name", "-of", "csv=p=0", r.storagePath,
    ]).toString().trim();
    expect(probe).toBe("h264,108,192");

    // Idempotent: a second run finds nothing missing.
    expect(await ensureRenditions(asset.id)).toEqual({ created: 0, failed: 0 });
  });
});
