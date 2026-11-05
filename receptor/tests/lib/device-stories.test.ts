import { describe, expect, it } from "vitest";
import { buildDeviceStories, outageText } from "@/lib/device-stories";

const ev = (type: string, at: string, detail: string | null = null, assetId = "DEMO-01-1") => ({ id: `${assetId}-${type}-${at}`, assetId, type, at, detail });

describe("Eszköznapló stories", () => {
  it("tells DEMO-01-1's morning of 2026-11-05 in three lines", () => {
    const stories = buildDeviceStories([
      ev("shutdown_clean", "2026-11-05T03:30:49Z"), ev("boot", "2026-11-05T03:31:34Z", "bootCount=21"),
      ev("power_loss", "2026-11-05T08:01:46Z", "last seen alive"), ev("boot", "2026-11-05T08:08:15Z", "bootCount=22"),
      ev("outage", "2026-11-05T10:30:22Z", "min=6 samples=1 wifiOff=0 noNet=0 state=COMPLETED rssi=-58..-58 saved=0 tempMax=54"),
    ]);
    expect(stories.map((s) => [s.title, s.minutes])).toEqual([
      ["Internetkimaradás", 6],
      ["Áramszünet (vagy lefagyás)", 6],
      ["Éjszakai újraindítás", 1],
    ]);
    expect(stories[0].from).toBe("2026-11-05T10:24:22.000Z");
    expect(stories[0].text).toContain("a router mögött");
    expect(stories[2].nightly).toBe(true);
  });

  it("says where an outage was", () => {
    expect(outageText("min=12 wifiOff=3 noNet=12")).toContain("ki volt kapcsolva a Wi-Fi");
    expect(outageText("min=12 wifiOff=0 noNet=12 state=DISCONNECTED")).toContain("elvesztette a Wi-Fi kapcsolatot");
    expect(outageText("min=6 wifiOff=0 noNet=0 rssi=-75..-80 tempMax=72")).toMatch(/gyenge jel[^]*meleg/);
  });

  it("keeps devices apart and leaves an unmatched boot on its own", () => {
    const stories = buildDeviceStories([ev("power_loss", "2026-11-05T13:08:00Z", null, "DEMO-02-3"), ev("boot", "2026-11-05T13:09:00Z", null, "DEMO-01-1")]);
    expect(stories.map((s) => `${s.assetId} ${s.title}`).sort()).toEqual(["DEMO-01-1 Bekapcsolás", "DEMO-02-3 Áramszünet (vagy lefagyás)"]);
  });
});
