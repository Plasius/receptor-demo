import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

// Provider lookup by IP prefix, and a mailer that only records — no network in tests.
vi.mock("@/server/signage/asn", () => ({
  lookupProvider: async (ip: string | null) => {
    if (!ip) return null;
    if (ip.startsWith("84.")) return { asn: 5483, provider: "Magyar Lumen" };
    if (ip.startsWith("37.")) return { asn: 21334, provider: "Vodafone Magyarorszag" };
    if (ip.startsWith("85.")) return { asn: 9999, provider: "Magyar Lumen" }; // same company, other ASN
    if (ip.startsWith("99.") && providerReady) return { asn: 5483, provider: "Magyar Lumen" };
    return null;
  },
}));
let providerReady = false;
const mails: { to: string[]; subject: string; text: string }[] = [];
vi.mock("@/server/mail/send", () => ({
  mailEnabled: () => true,
  sendMail: async (m: { to: string[]; subject: string; text: string }) => {
    mails.push(m);
    return true;
  },
}));

const { checkOfflineDevices, inQuietHours, purgeAntiTheftHistory, recordDeviceEvents, recordHardware, trackNetwork } = await import(
  "@/server/signage/anti-theft"
);
const { setSetting } = await import("@/server/settings/service");

async function device(registered = true) {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const d = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
  if (registered) await prisma.device.update({ where: { id: d.id }, data: { playerSecretHash: `hash-${d.id}`, registeredAt: new Date() } });
  return d;
}

const MIN = 60_000;

beforeEach(async () => {
  mails.length = 0;
  await setSetting("alerts.recipients", "operator@example.com");
  await setSetting("alerts.offlineMinutes", "30");
  await setSetting("alerts.quietFrom", "");
  await setSetting("alerts.quietTo", "");
});

describe("quiet hours", () => {
  it("handles windows across midnight, in Budapest time", () => {
    // 22:30 Budapest = 21:30Z in winter.
    expect(inQuietHours(new Date("2026-11-10T21:30:00Z"), "22:00", "06:00")).toBe(true);
    expect(inQuietHours(new Date("2026-11-10T04:30:00Z"), "22:00", "06:00")).toBe(true);
    expect(inQuietHours(new Date("2026-11-10T06:00:00Z"), "22:00", "06:00")).toBe(false);
    expect(inQuietHours(new Date("2026-11-10T12:00:00Z"), "12:00", "14:00")).toBe(true);
    expect(inQuietHours(new Date("2026-11-10T12:00:00Z"), null, null)).toBe(false);
  });
});

describe("stolen-screen alert", () => {
  it("learns the first provider, ignores new IPs from it, alerts once on a foreign one", async () => {
    const d = await device();
    const t = new Date("2026-10-29T10:00:00Z");
    await trackNetwork(d.id, "84.1.1.1", "ethernet", t);
    await trackNetwork(d.id, "84.1.1.1", "ethernet", new Date(t.getTime() + MIN));
    await trackNetwork(d.id, "84.9.9.9", "ethernet", new Date(t.getTime() + 2 * MIN)); // same provider, new IP
    expect(await prisma.deviceAlert.count({ where: { deviceId: d.id } })).toBe(0);
    expect(mails).toHaveLength(0);

    await trackNetwork(d.id, "37.5.5.5", "wifi", new Date(t.getTime() + 3 * MIN));
    await trackNetwork(d.id, "37.5.5.6", "wifi", new Date(t.getTime() + 4 * MIN));
    const alerts = await prisma.deviceAlert.findMany({ where: { deviceId: d.id } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: "foreign_network", ip: "37.5.5.5", asn: 21334 });
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("LOPÁSGYANÚ");
    expect(mails[0].text).toContain("37.5.5.5");

    // Every IP stretch is kept with its times (the police trail).
    const sessions = await prisma.deviceIpSession.findMany({ where: { deviceId: d.id }, orderBy: { firstAt: "asc" } });
    expect(sessions.map((s) => s.ip)).toEqual(["84.1.1.1", "84.9.9.9", "37.5.5.5", "37.5.5.6"]);
  });

  it("learns every network of the first 24 h after registration (set up on a hotspot, then site internet)", async () => {
    const d = await device();
    const registered = new Date("2026-10-30T18:30:00Z");
    await prisma.device.update({ where: { id: d.id }, data: { registeredAt: registered } });
    await trackNetwork(d.id, "84.1.1.1", "wifi", new Date("2026-10-30T18:35:00Z")); // technician's hotspot
    await trackNetwork(d.id, "37.1.1.1", "wifi", new Date("2026-10-30T18:45:00Z")); // the site's own provider
    expect(await prisma.deviceAlert.count({ where: { deviceId: d.id } })).toBe(0);
    expect((await prisma.deviceNetworkSeen.findMany({ where: { deviceId: d.id } })).map((n) => n.asn).sort((a, b) => a - b)).toEqual([5483, 21334]);
  });

  it("after the first day a never-seen provider is a theft alert again", async () => {
    const d = await device();
    await prisma.device.update({ where: { id: d.id }, data: { registeredAt: new Date("2026-10-01T10:00:00Z") } });
    await trackNetwork(d.id, "84.1.1.1", "ethernet", new Date("2026-10-05T10:00:00Z"));
    await trackNetwork(d.id, "37.1.1.1", "wifi", new Date("2026-10-05T11:00:00Z"));
    expect(await prisma.deviceAlert.count({ where: { deviceId: d.id, kind: "foreign_network" } })).toBe(1);
  });

  it("treats another ASN of the same company as home", async () => {
    const d = await device();
    await trackNetwork(d.id, "84.1.1.1", "cellular", new Date("2026-10-29T10:00:00Z"));
    await trackNetwork(d.id, "85.1.1.1", "cellular", new Date("2026-10-29T10:05:00Z"));
    expect(await prisma.deviceAlert.count({ where: { deviceId: d.id } })).toBe(0);
  });

  it("learns the baseline later if the provider was unknown at the first heartbeat", async () => {
    const d = await device();
    providerReady = false;
    await trackNetwork(d.id, "99.1.1.1", "ethernet", new Date("2026-10-29T10:00:00Z"));
    expect(await prisma.deviceNetworkSeen.count({ where: { deviceId: d.id } })).toBe(0);
    providerReady = true;
    await trackNetwork(d.id, "99.1.1.1", "ethernet", new Date("2026-10-29T10:06:00Z"));
    expect(await prisma.deviceNetworkSeen.findMany({ where: { deviceId: d.id } })).toMatchObject([{ asn: 5483 }]);
    await trackNetwork(d.id, "37.1.1.1", "wifi", new Date("2026-10-29T10:07:00Z"));
    expect(await prisma.deviceAlert.count({ where: { deviceId: d.id } })).toBe(1);
  });

  it("never touches device credentials", async () => {
    const d = await device();
    const before = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    await trackNetwork(d.id, "84.1.1.1", "ethernet", new Date());
    await trackNetwork(d.id, "37.1.1.1", "wifi", new Date());
    const after = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    expect(after.playerSecretHash).toBe(before.playerSecretHash);
    expect(after.registeredAt?.getTime()).toBe(before.registeredAt?.getTime());
    expect(after.registrationToken).toBe(before.registrationToken);
  });

  it("keeps a stolen screen's IP history past 90 days", async () => {
    const kept = await device();
    const purged = await device();
    const old = new Date("2026-06-01T10:00:00Z");
    await trackNetwork(kept.id, "84.1.1.1", null, old);
    await trackNetwork(purged.id, "84.1.1.1", null, old);
    await prisma.device.update({ where: { id: kept.id }, data: { theftReportedAt: new Date() } });
    await purgeAntiTheftHistory(new Date("2026-10-29T10:00:00Z"));
    expect(await prisma.deviceIpSession.count({ where: { deviceId: kept.id } })).toBe(1);
    expect(await prisma.deviceIpSession.count({ where: { deviceId: purged.id } })).toBe(0);
  });
});

describe("went-dark e-mail", () => {
  it("mails once when silent past the threshold, and again when back", async () => {
    const d = await device();
    const now = new Date("2026-10-29T10:00:00Z");
    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: new Date(now.getTime() - 20 * MIN) } });
    await checkOfflineDevices(now);
    expect(await prisma.deviceAlert.count({ where: { deviceId: d.id } })).toBe(0);

    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: new Date(now.getTime() - 40 * MIN) } });
    await checkOfflineDevices(now);
    await checkOfflineDevices(new Date(now.getTime() + 5 * MIN));
    const mine = () => mails.filter((m) => m.subject.includes(d.assetId));
    expect(mine().map((m) => m.subject)).toEqual([expect.stringContaining("Nem jelentkezik")]);

    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: new Date(now.getTime() + 9 * MIN) } });
    await checkOfflineDevices(new Date(now.getTime() + 10 * MIN));
    expect(mine().map((m) => m.subject)).toEqual([expect.stringContaining("Nem jelentkezik"), expect.stringContaining("Újra él")]);
    const alert = await prisma.deviceAlert.findFirstOrThrow({ where: { deviceId: d.id } });
    expect(alert.resolution).toBe("back_online");
  });

  it("says in the back-online mail when the player rebooted itself during the outage", async () => {
    const d = await device();
    const now = new Date("2026-10-29T10:00:00Z");
    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: new Date(now.getTime() - 40 * MIN) } });
    await checkOfflineDevices(now);
    await prisma.device.update({
      where: { id: d.id },
      data: { lastSeenAt: new Date(now.getTime() + 9 * MIN), lastConnectivityRebootAt: new Date(now.getTime() + 5 * MIN) },
    });
    await checkOfflineDevices(new Date(now.getTime() + 10 * MIN));
    const back = mails.find((m) => m.subject.startsWith("Újra él") && m.subject.includes(d.assetId));
    expect(back?.text).toContain("kapcsolatvesztés miatt újraindította magát");
  });

  it("holds the mail during quiet hours and sends it after", async () => {
    await setSetting("alerts.quietFrom", "22:00");
    await setSetting("alerts.quietTo", "06:00");
    const d = await device();
    const night = new Date("2026-11-10T01:00:00Z"); // 02:00 Budapest
    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: new Date(night.getTime() - 60 * MIN) } });
    await checkOfflineDevices(night);
    expect(mails.filter((m) => m.subject.includes(d.assetId))).toHaveLength(0);
    await checkOfflineDevices(new Date("2026-11-10T05:05:00Z")); // 06:05 Budapest
    expect(mails.filter((m) => m.subject.includes(d.assetId))).toHaveLength(1);
  });

  it("does not mail about screens already long dark (e.g. on first deploy) or unregistered ones", async () => {
    const longDark = await device();
    const unregistered = await device(false);
    const now = new Date("2026-10-29T10:00:00Z");
    await prisma.device.update({ where: { id: longDark.id }, data: { lastSeenAt: new Date(now.getTime() - 3 * 24 * 60 * MIN) } });
    await prisma.device.update({ where: { id: unregistered.id }, data: { lastSeenAt: new Date(now.getTime() - 60 * MIN) } });
    await checkOfflineDevices(now);
    expect(mails.filter((m) => m.subject.includes(longDark.assetId) || m.subject.includes(unregistered.assetId))).toHaveLength(0);
    expect(await prisma.deviceAlert.count({ where: { deviceId: unregistered.id } })).toBe(0);
  });
});

describe("asset register and tamper log", () => {
  it("stores hardware identity and logs a change", async () => {
    const d = await device();
    await recordHardware(d.id, { serial: "HD123", wifiMac: "AA:BB:CC:00:11:22", model: "HD-A6" }, new Date());
    await recordHardware(d.id, { serial: "HD999" }, new Date());
    const after = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    expect(after).toMatchObject({ hwSerial: "HD999", hwWifiMac: "aa:bb:cc:00:11:22", hwModel: "HD-A6" });
    expect(await prisma.auditLog.count({ where: { entityId: d.id, field: "hwSerial" } })).toBe(1);
  });

  it("dedupes resent events and acknowledges all of them", async () => {
    const d = await device();
    const ev = [
      { id: "e1", type: "power_loss", at: "2026-10-29T09:00:00Z" },
      { id: "e2", type: "boot", at: "2026-10-29T09:01:00Z", detail: "bootCount=12" },
    ];
    expect(await recordDeviceEvents(d.id, ev)).toEqual(["e1", "e2"]);
    expect(await recordDeviceEvents(d.id, [...ev, { id: "e3", type: "usb_attached", at: "2026-10-29T09:05:00Z" }])).toEqual(["e1", "e2", "e3"]);
    expect(await prisma.deviceEvent.count({ where: { deviceId: d.id } })).toBe(3);
  });

  it("mails once per USB plug-in burst, not for resends or other events", async () => {
    const d = await device();
    await recordDeviceEvents(d.id, [{ id: "b1", type: "boot", at: "2026-12-03T21:00:00Z" }]);
    expect(mails).toHaveLength(0);
    const burst = [
      { id: "u1", type: "usb_attached", at: "2026-12-03T21:25:00Z", detail: "Unisoc Unisoc Phone" },
      { id: "u2", type: "usb_attached", at: "2026-12-03T21:26:00Z", detail: "Unisoc Unisoc Phone" },
    ];
    await recordDeviceEvents(d.id, burst);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("USB csatlakoztatás");
    expect(mails[0].text).toContain("Unisoc Unisoc Phone");
    expect(mails[0].text).toContain("2×");
    await recordDeviceEvents(d.id, burst); // resent
    await recordDeviceEvents(d.id, [{ id: "u3", type: "usb_attached", at: "2026-12-03T21:50:00Z", detail: "Unisoc Unisoc Phone" }]);
    expect(mails).toHaveLength(1); // same visit (within 30 min of the previous plug-in)
    await recordDeviceEvents(d.id, [{ id: "u4", type: "usb_attached", at: "2026-12-05T01:53:00Z", detail: "Unisoc Unisoc Phone" }]);
    expect(mails).toHaveLength(2);
  });

  it("alerts on a debug connection and recognises a phone by its serial", async () => {
    const a = await device();
    const b = await device();
    await recordDeviceEvents(a.id, [{ id: "s1", type: "usb_attached", at: "2026-12-08T01:00:00Z", detail: "Unisoc Phone; id=1782:4001; serial=ABC123" }]);
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain("most látjuk először");
    await recordDeviceEvents(b.id, [{ id: "s2", type: "usb_attached", at: "2026-12-09T01:00:00Z", detail: "Unisoc Phone; id=1782:4001; serial=ABC123" }]);
    expect(mails).toHaveLength(2);
    expect(mails[1].text).toContain("már járt itt");
    await recordDeviceEvents(b.id, [{ id: "a1", type: "adb_connected", at: "2026-12-09T01:02:00Z", detail: "usb; key=SHA256:xyz" }]);
    expect(mails).toHaveLength(3);
    expect(mails[2].subject).toContain("ADB");
    await recordDeviceEvents(b.id, [{ id: "a2", type: "adb_disconnected", at: "2026-12-09T01:10:00Z" }]);
    expect(mails).toHaveLength(3);
  });
});
