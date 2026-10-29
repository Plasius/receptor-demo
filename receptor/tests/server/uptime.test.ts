import { describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { bucketStartOf, getUptimeHistory, purgeUptimeHistory, recordHeartbeat } from "@/server/signage/uptime";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

async function device() {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  return createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
}

const H = 3_600_000;

describe("uptime history", () => {
  it("one row per 5-minute block however many heartbeats arrive", async () => {
    const d = await device();
    const t = new Date("2026-10-28T10:01:00Z");
    for (let s = 0; s < 4; s++) await recordHeartbeat(d.id, new Date(t.getTime() + s * 60_000));
    expect(await prisma.deviceUptimeBucket.count({ where: { deviceId: d.id } })).toBe(1);
    expect(bucketStartOf(t).toISOString()).toBe("2026-10-28T10:00:00.000Z");
  });

  it("hours before history began are unknown, not down; gaps count as down", async () => {
    const up = await device();
    const gappy = await device();
    const now = new Date("2026-10-28T12:30:00Z");
    // Both beat through 10:00–11:59; the gappy one misses 11:00–11:29.
    for (let m = 0; m < 120; m += 5) {
      const t = new Date(Date.UTC(2026, 9, 28, 10, m));
      await recordHeartbeat(up.id, t);
      if (!(m >= 60 && m < 90)) await recordHeartbeat(gappy.id, t);
    }
    // Restrict "tracked from" to these rows: other tests' rows are older or newer, so use only these two ids.
    const h = await getUptimeHistory([up.id, gappy.id], now);
    const a = h.devices.find((d) => d.deviceId === up.id)!;
    const b = h.devices.find((d) => d.deviceId === gappy.id)!;
    const idx = (iso: string) => (new Date(iso).getTime() - h.windowStart.getTime()) / H;
    expect(a.hours[idx("2026-10-28T10:00:00Z")]).toBe(1);
    expect(b.hours[idx("2026-10-28T11:00:00Z")]).toBe(0.5);
    expect(h.devices.every((d) => d.hours.length === 168 && d.blocks.length === 288)).toBe(true);
    const block = (iso: string) => (new Date(iso).getTime() - h.dayStart.getTime()) / 300_000;
    expect(b.blocks[block("2026-10-28T10:55:00Z")]).toBe(true);
    expect(b.blocks[block("2026-10-28T11:10:00Z")]).toBe(false);
    expect(b.blocks[block("2026-10-28T12:30:00Z")]).toBeNull(); // the current block is not finished
    expect(b.uptime!).toBeLessThan(a.uptime!);
  });

  it("forgets blocks older than 7 days", async () => {
    const d = await device();
    const now = new Date("2026-10-28T12:00:00Z");
    await recordHeartbeat(d.id, new Date(now.getTime() - 8 * 24 * H));
    await recordHeartbeat(d.id, new Date(now.getTime() - 1 * H));
    await purgeUptimeHistory(now);
    expect(await prisma.deviceUptimeBucket.count({ where: { deviceId: d.id } })).toBe(1);
  });
});
