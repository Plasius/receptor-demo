import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

const mails: { subject: string; text: string }[] = [];
vi.mock("@/server/mail/send", () => ({
  mailEnabled: () => true,
  sendMail: async (m: { subject: string; text: string }) => {
    mails.push(m);
    return true;
  },
}));
vi.mock("@/server/push/send", () => ({ sendPush: async () => 0 }));
vi.mock("@/server/signage/anti-theft", () => ({
  getAlertSettings: async () => ({ recipients: ["a@example.hu"], quietFrom: null, quietTo: null }),
  inQuietHours: () => false,
}));

const { checkPlaybackErrors, isFailingHour, shouldAutoRecover } = await import("@/server/signage/playback-alerts");

const H = 3_600_000;
const now = new Date(Date.now() + 366 * 24 * H);
now.setUTCMinutes(10, 0, 0);
const hour = (back: number) => new Date(Math.floor(now.getTime() / H) * H - back * H);

async function device() {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const d = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
  return { ...d, networkId: network.id };
}
const log = (d: { id: string; networkId: string }, back: number, playCount: number, errorCount: number) =>
  prisma.playLog.create({ data: { deviceId: d.id, networkId: d.networkId, slotIndex: 0, hourStart: hour(back), playCount, playedMs: 1, errorCount } });
const alerts = (id: string) => prisma.deviceAlert.findMany({ where: { deviceId: id, kind: "playback_errors" } });

beforeEach(() => {
  mails.length = 0;
});

describe("failing-screen alert", () => {
  it("fires from 5 %, and not on too few plays", () => {
    expect(isFailingHour({ plays: 360, errors: 18 })).toBe(true);
    expect(isFailingHour({ plays: 360, errors: 17 })).toBe(false);
    expect(isFailingHour({ plays: 20, errors: 20 })).toBe(false);
  });

  it("opens one incident, mails once, and closes with a mail when a later hour is clean", async () => {
    const d = await device();
    await log(d, 1, 360, 334);
    await checkPlaybackErrors(now);
    await checkPlaybackErrors(now);
    expect(await alerts(d.id)).toHaveLength(1);
    expect(mails.filter((m) => m.subject.startsWith("Hibás lejátszás") && m.subject.includes(d.assetId))).toHaveLength(1);
    expect(mails.find((m) => m.subject.includes(d.assetId))?.text).toContain("93 %");

    await log(d, 0, 360, 0);
    await checkPlaybackErrors(now);
    const [a] = await alerts(d.id);
    expect(a.closedAt).not.toBeNull();
    expect(a.resolution).toBe("recovered");
    expect(mails.some((m) => m.subject.startsWith("Rendben") && m.subject.includes(d.assetId))).toBe(true);
  });

  it("ignores an old backlog and a healthy screen", async () => {
    const old = await device();
    await log(old, 5, 360, 360);
    const healthy = await device();
    await log(healthy, 1, 360, 2);
    await checkPlaybackErrors(now);
    expect(await alerts(old.id)).toHaveLength(0);
    expect(await alerts(healthy.id)).toHaveLength(0);
  });
});

describe("automatic recovery", () => {
  async function failing() {
    const d = await device();
    await log(d, 1, 360, 350);
    await prisma.device.update({
      where: { id: d.id },
      data: { lastSeenAt: now, lastUptimeSec: 50_000, lastPlaybackError: "NOTHING_RENDERED", playerSecretHash: `h-${d.id}` },
    });
    return d;
  }
  const row = (id: string) => prisma.device.findUniqueOrThrow({ where: { id } });
  const later = (min: number) => new Date(now.getTime() + min * 60_000);

  it("saves the log first, reboots once, and never twice for the same alert", async () => {
    const d = await failing();
    await checkPlaybackErrors(now); // opens the alert
    await checkPlaybackErrors(later(1)); // asks for the log
    let dev = await row(d.id);
    expect(dev.logRequestId).not.toBeNull();
    expect(dev.rebootRequestId).toBeNull();

    await prisma.device.update({ where: { id: d.id }, data: { logRequestId: null, logRequestedAt: null, lastLogAt: later(2), lastSeenAt: later(2) } });
    await checkPlaybackErrors(later(3));
    dev = await row(d.id);
    const firstReboot = dev.rebootRequestId;
    expect(firstReboot).not.toBeNull();
    expect(mails.some((m) => m.subject.startsWith("Automatikus") && m.subject.includes(d.assetId) && m.text.includes("elmentve"))).toBe(true);

    // Reboot confirmed, still failing, same alert open: nothing more.
    await prisma.device.update({ where: { id: d.id }, data: { rebootRequestId: null, rebootRequestedAt: null, lastSeenAt: later(5) } });
    await checkPlaybackErrors(later(6));
    dev = await row(d.id);
    expect(dev.rebootRequestId).toBeNull();
    expect((await alerts(d.id)).filter((a) => a.autoRebootAt)).toHaveLength(1);
  });

  it("reboots anyway if the log never arrives", async () => {
    const d = await failing();
    await checkPlaybackErrors(now);
    await checkPlaybackErrors(later(1));
    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: later(5) } });
    await checkPlaybackErrors(later(6));
    expect((await row(d.id)).rebootRequestId).toBeNull(); // still waiting
    await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: later(12) } });
    await checkPlaybackErrors(later(12));
    expect((await row(d.id)).rebootRequestId).not.toBeNull();
  });

  it("acts only on a current problem", () => {
    const hourStart = hour(0);
    const at = new Date(hourStart.getTime() + 10 * 60_000);
    const ok = {
      failingHour: new Date(hourStart.getTime() - H),
      lastSeenAt: at,
      lastUptimeSec: 50_000,
      lastPlaybackError: "x",
      active: true,
      theftReportedAt: null,
      rebootRequestId: null,
      lastAutoRebootAt: null,
    };
    expect(shouldAutoRecover(ok, at)).toBe(true);
    expect(shouldAutoRecover({ ...ok, lastPlaybackError: null }, at)).toBe(false); // error gone
    expect(shouldAutoRecover({ ...ok, lastUptimeSec: 300 }, at)).toBe(false); // restarted since that hour
    expect(shouldAutoRecover({ ...ok, failingHour: new Date(hourStart.getTime() - 2 * H) }, at)).toBe(false); // old hour
    expect(shouldAutoRecover({ ...ok, lastSeenAt: new Date(at.getTime() - 10 * 60_000) }, at)).toBe(false); // offline
    expect(shouldAutoRecover({ ...ok, lastAutoRebootAt: new Date(at.getTime() - H) }, at)).toBe(false); // under 3 h
    expect(shouldAutoRecover({ ...ok, lastAutoRebootAt: new Date(at.getTime() - 4 * H) }, at)).toBe(true);
  });
});
