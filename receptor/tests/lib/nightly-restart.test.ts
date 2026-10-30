import { describe, expect, it } from "vitest";
import { isNightlyRestartEvent } from "@/lib/nightly-restart";

describe("nightly restart events (hidden by default in the tamper log)", () => {
  it("matches boot / clean shutdown between 04:25 and 05:45 Budapest time", () => {
    // 04:41 Budapest = 03:41Z in winter.
    expect(isNightlyRestartEvent("boot", "2026-11-10T03:41:00Z")).toBe(true);
    expect(isNightlyRestartEvent("shutdown_clean", "2026-11-10T03:40:30Z")).toBe(true);
    expect(isNightlyRestartEvent("boot", "2026-11-10T12:00:00Z")).toBe(false);
  });

  it("never hides a power loss or any other event, even at night", () => {
    expect(isNightlyRestartEvent("power_loss", "2026-11-10T03:41:00Z")).toBe(false);
    expect(isNightlyRestartEvent("usb_attached", "2026-11-10T03:41:00Z")).toBe(false);
  });
});
