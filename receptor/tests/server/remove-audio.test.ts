import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { saveFile } from "@/server/storage/adapter";
import { createTestBooking, createTestClient, createTestNetwork } from "./fixtures";

const ffmpeg = process.env.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg";
const ffprobe = ffmpeg.replace(/ffmpeg$/, "ffprobe");
const hasFfmpeg = (() => {
  try {
    execFileSync(ffmpeg, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

vi.mock("@/server/auth/guard", () => ({ requirePermission: async () => ({ id: null, role: "admin" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

describe.skipIf(!hasFfmpeg)("removeAudioAction (real ffmpeg)", () => {
  it("makes a silent copy as a new creative and switches the campaign to it", async () => {
    process.env.FFMPEG_PATH = ffmpeg;
    process.env.FFPROBE_PATH = ffprobe;
    const { removeAudioAction } = await import("@/server/signage/actions");

    const src = `/tmp/receptor-audio-src-${Date.now()}.mp4`;
    execFileSync(ffmpeg, [
      "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=108x192:rate=25",
      "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", src,
    ]);
    const { storagePath, contentHash } = await saveFile("media", readFileSync(src), "with-audio.mp4");
    const original = await prisma.mediaAsset.create({
      data: {
        filename: "with-audio.mp4", contentHash, mimeType: "video/mp4", sizeBytes: 1, storagePath,
        mediaType: "video", durationSec: 1, widthPx: 108, heightPx: 192, codecName: "h264", fps: 25, hasAudio: true,
      },
    });
    const campaign = await createTestBooking({
      networkId: (await createTestNetwork()).id, clientId: (await createTestClient()).id, slotIndex: 0,
      startDate: new Date("2026-01-01"), endDate: new Date("2099-01-01"),
    });
    await prisma.campaignMedia.create({ data: { campaignId: campaign.id, mediaAssetId: original.id, position: 0 } });

    const result = await removeAudioAction(original.id);
    expect(result.ok).toBe(true);

    const rotation = await prisma.campaignMedia.findFirstOrThrow({ where: { campaignId: campaign.id }, include: { mediaAsset: true } });
    const copy = rotation.mediaAsset;
    expect(copy.id).not.toBe(original.id); // a new id: players never see changed bytes under an old id
    expect(copy.hasAudio).toBe(false);
    expect(copy.filename).toBe("with-audio (hang nélkül).mp4");
    const streams = execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", copy.storagePath]).toString().trim();
    expect(streams).toBe("video");
    // No play history → the original is gone.
    expect(await prisma.mediaAsset.findUnique({ where: { id: original.id } })).toBeNull();
  });
});
