import { describe, expect, it, vi } from "vitest";

// Production may have no ffmpeg: point at a binary that does not exist.
vi.stubEnv("FFMPEG_PATH", "/nonexistent/ffmpeg");
const { normalizeVideo } = await import("@/server/creative-check/transcode");

describe("normalizeVideo without ffmpeg", () => {
  it("keeps the upload as it came instead of failing it", async () => {
    const input = Buffer.from("not really a video");
    const result = await normalizeVideo(input, "clip.mp4", {
      codecName: "hevc",
      hasAudio: false,
      widthPx: 1080,
      heightPx: 1920,
      fps: 25,
      durationSec: 10,
    } as never);
    expect(result).toEqual({ buffer: input, changed: null, skipped: "ffmpeg_missing" });
  });
});
