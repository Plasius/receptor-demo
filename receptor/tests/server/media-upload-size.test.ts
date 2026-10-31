import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { storeUploadedMedia } from "@/server/signage/media-upload";
import { createTestUser } from "./fixtures";

const ffmpeg = process.env.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg";
const hasFfmpeg = (() => {
  try {
    execFileSync(ffmpeg, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

let n = 0;
function clip(w: number, h: number): File {
  const out = `/tmp/receptor-upload-size-${Date.now()}-${++n}.mp4`;
  execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", `testsrc=size=${w}x${h}:rate=25`, "-t", "0.2", "-pix_fmt", "yuv420p", out]);
  return new File([readFileSync(out)], `clip-${n}.mp4`, { type: "video/mp4" });
}
function picture(w: number, h: number): File {
  const out = `/tmp/receptor-upload-size-${Date.now()}-${++n}.png`;
  execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", `testsrc=size=${w}x${h}:rate=1`, "-frames:v", "1", out]);
  return new File([readFileSync(out)], `pic-${n}.png`, { type: "image/png" });
}

describe.skipIf(!hasFfmpeg)("upload size limit (Full HD)", () => {
  it("refuses a video or image above Full HD and stores nothing", async () => {
    const actor = await createTestUser("admin");
    const before = await prisma.mediaAsset.count();
    for (const file of [clip(2160, 3840), clip(1082, 1920), picture(2160, 3840)]) {
      const result = await storeUploadedMedia(actor as never, file, { durationOverride: 10 });
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error).toContain("Legfeljebb Full HD");
    }
    expect(await prisma.mediaAsset.count()).toBe(before);
  }, 60_000);

  it("accepts exactly Full HD, portrait or landscape", async () => {
    const actor = await createTestUser("admin");
    for (const file of [clip(1080, 1920), clip(1920, 1080)]) {
      expect((await storeUploadedMedia(actor as never, file, {})).ok).toBe(true);
    }
  }, 60_000);
});
