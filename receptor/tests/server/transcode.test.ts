import { describe, expect, it } from "vitest";
import { ffmpegArgs, maxBitrate, stripAudioArgs, targetFps } from "@/server/creative-check/transcode";
import type { VideoProbeResult } from "@/server/creative-check/ffprobe";

const probe = (o: Partial<VideoProbeResult>): VideoProbeResult => ({
  widthPx: 1080,
  heightPx: 1920,
  durationSec: 10,
  formats: ["mp4"],
  codecName: "h264",
  fps: 30,
  hasAudio: false,
  ...o,
});

describe("video normalization rules", () => {
  it("leaves H.264 alone — with or without an audio track", () => {
    expect(ffmpegArgs(probe({}), "in", "out")).toBeNull();
    expect(ffmpegArgs(probe({ hasAudio: true }), "in", "out")).toBeNull();
  });

  it("keeps the audio track when re-encoding (removal is a separate, explicit step)", () => {
    const args = ffmpegArgs(probe({ codecName: "hevc", hasAudio: true }), "in", "out")!;
    expect(args).not.toContain("-an");
    expect(args.join(" ")).toContain("-map 0:a:0?");
  });

  it("strips audio by stream copy, without re-encoding the video", () => {
    const args = stripAudioArgs("in", "out");
    expect(args).toContain("-an");
    expect(args).toContain("copy");
    expect(args).not.toContain("libx264");
  });

  it("re-encodes HEVC to H.264 at a constant 25/30 fps within the spec bitrate", () => {
    const args = ffmpegArgs(probe({ codecName: "hevc", fps: 29.97 }), "in", "out")!;
    expect(args).toContain("libx264");
    expect(args).toContain("fps=30");
    expect(args).toContain("12M");
    expect(targetFps(25)).toBe(25);
    expect(targetFps(29.97)).toBe(30);
    expect(maxBitrate({ widthPx: 2160, heightPx: 3840 })).toBe("35M");
  });
});
