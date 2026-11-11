import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

type Sent = { subject: string; text: string; attachments?: unknown[] };
const mails: Sent[] = [];
const pushes: { title: string }[] = [];
vi.mock("@/server/mail/send", () => ({
  mailEnabled: () => true,
  sendMail: async (m: Sent) => {
    mails.push(m);
    return true;
  },
}));
vi.mock("@/server/push/send", () => ({
  sendPush: async (p: { title: string }) => {
    pushes.push(p);
    return 1;
  },
}));
vi.mock("@/server/signage/anti-theft", () => ({
  getAlertSettings: async () => ({ recipients: ["a@example.hu"], quietFrom: null, quietTo: null }),
  inQuietHours: () => false,
}));

const { analyseFilmstrip, filmstripGrid, judge, verdictOf, runPlaybackChecks } = await import("@/server/signage/playback-check");

const fixture = (name: string) => readFileSync(path.join(__dirname, "..", "fixtures", "screenshots", name));
const FROZEN = fixture("frozen-filmstrip.jpg");
const SLOW = fixture("slow-video-filmstrip.jpg");
const BLACK = fixture("black-filmstrip.jpg");

const MIN = 60_000;
// Far in the future so other test files' events and alerts never fall in the window.
const t0 = new Date(Date.now() + 400 * 24 * 60 * MIN);
const at = (m: number) => new Date(t0.getTime() + m * MIN);

beforeEach(() => {
  mails.length = 0;
  pushes.length = 0;
});

describe("filmstrip analysis (real screenshots)", () => {
  it("reads the 4-across grid of a portrait screen", () => {
    expect(filmstripGrid(958, 423)).toEqual({ cols: 4, rows: 1, fw: 238, fh: 423 });
    expect(filmstripGrid(958, 540).cols).toBe(2); // landscape screens give 2 × 2
  });

  it("frozen video (DEMO-03-1, 1 Nov) stands still; a slow creative still moves; black is black", async () => {
    expect((await analyseFilmstrip(FROZEN)).verdict).toBe("still");
    const slow = await analyseFilmstrip(SLOW);
    expect(slow.verdict).toBe("moving");
    expect(slow.motion).toBeGreaterThan(0.02);
    expect((await analyseFilmstrip(BLACK)).verdict).toBe("black");
  });
});

describe("judge", () => {
  const still = (v: number) => verdictOf([Buffer.alloc(100, v), Buffer.alloc(100, v)]);
  const black = verdictOf([Buffer.alloc(100, 0), Buffer.alloc(100, 0)]);
  const ctx = { gapSec: 61, loopSec: 50, hasStills: false };

  it("same still picture twice = frozen; different pictures = playing", () => {
    expect(judge(still(120), still(120), ctx).result).toBe("frozen");
    expect(judge(still(120), still(40), ctx).result).toBe("playing");
    expect(judge(black, black, ctx).result).toBe("frozen");
  });

  it("never reboots on a still image caught twice one loop apart", () => {
    expect(judge(still(120), still(120), { gapSec: 60.5, loopSec: 60, hasStills: true }).result).toBe("inconclusive");
    expect(judge(still(120), still(120), { gapSec: 60.5, loopSec: 60, hasStills: false }).result).toBe("frozen");
  });
});

async function screen() {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const d = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
  await prisma.device.update({ where: { id: d.id }, data: { playerSecretHash: "x", lastSeenAt: at(0), lastUptimeSec: 600 } });
  return d;
}

/** What the screenshot route does when the player answers. */
async function upload(deviceId: string, bytes: Buffer, when: Date) {
  const d = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
  const requestId = d.screenshotRequestId!;
  expect(requestId).toBeTruthy();
  await prisma.deviceScreenshot.upsert({
    where: { deviceId },
    create: { deviceId, requestId, capturedAt: when, bytes: new Uint8Array(bytes) },
    update: { requestId, capturedAt: when, bytes: new Uint8Array(bytes) },
  });
  await prisma.device.update({ where: { id: deviceId }, data: { screenshotRequestId: null, screenshotRequestedAt: null, lastSeenAt: when } });
}

describe("check after a power loss", () => {
  it("a moving first shot ends the check: no second shot, no reboot, no mail", async () => {
    const d = await screen();
    await prisma.deviceEvent.create({ data: { deviceId: d.id, eventId: `e-${d.id}`, type: "power_loss", at: at(-20), receivedAt: at(0) } });
    await runPlaybackChecks(at(0));
    await upload(d.id, SLOW, at(1));
    await runPlaybackChecks(at(1));
    const c = await prisma.devicePlaybackCheck.findFirstOrThrow({ where: { deviceId: d.id } });
    expect(c.result).toBe("playing");
    expect(c.shot2RequestId).toBeNull();
    expect((await prisma.device.findUniqueOrThrow({ where: { id: d.id } })).rebootRequestId).toBeNull();
    expect(mails).toHaveLength(0);
  });

  it("two frozen shots reboot once, with mail (both shots attached) and push", async () => {
    const d = await screen();
    await prisma.deviceEvent.create({ data: { deviceId: d.id, eventId: `e-${d.id}`, type: "power_loss", at: at(-20), receivedAt: at(0) } });
    await runPlaybackChecks(at(0));
    await upload(d.id, FROZEN, at(1));
    await runPlaybackChecks(at(1));
    await upload(d.id, FROZEN, at(2));
    await runPlaybackChecks(at(2));
    const c = await prisma.devicePlaybackCheck.findFirstOrThrow({ where: { deviceId: d.id } });
    expect(c.result).toBe("rebooted");
    expect((await prisma.device.findUniqueOrThrow({ where: { id: d.id } })).rebootRequestId).toBeTruthy();
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toMatch(/^Automatikus újraindítás/);
    expect(mails[0].attachments).toHaveLength(2);
    expect(pushes).toHaveLength(1);

    // The same incident never starts a second check.
    await prisma.deviceEvent.create({ data: { deviceId: d.id, eventId: `e2-${d.id}`, type: "outage", at: at(3), receivedAt: at(3) } });
    await runPlaybackChecks(at(3));
    expect(await prisma.devicePlaybackCheck.count({ where: { deviceId: d.id } })).toBe(1);
  });

  it("waits until the screen has been up for 3 minutes", async () => {
    const d = await screen();
    await prisma.device.update({ where: { id: d.id }, data: { lastUptimeSec: 60 } });
    await prisma.deviceEvent.create({ data: { deviceId: d.id, eventId: `e-${d.id}`, type: "power_loss", at: at(-5), receivedAt: at(0) } });
    await runPlaybackChecks(at(0));
    expect((await prisma.device.findUniqueOrThrow({ where: { id: d.id } })).screenshotRequestId).toBeNull();
    await prisma.device.update({ where: { id: d.id }, data: { lastUptimeSec: 240 } });
    await runPlaybackChecks(at(2));
    expect((await prisma.device.findUniqueOrThrow({ where: { id: d.id } })).screenshotRequestId).toBeTruthy();
  });

  it("does not reboot twice within 3 hours: mails instead", async () => {
    const d = await screen();
    await prisma.devicePlaybackCheck.create({ data: { deviceId: d.id, reason: "outage", createdAt: at(-120), rebootAt: at(-120), finishedAt: at(-120), result: "rebooted" } });
    await prisma.deviceEvent.create({ data: { deviceId: d.id, eventId: `e-${d.id}`, type: "power_loss", at: at(-5), receivedAt: at(0) } });
    await runPlaybackChecks(at(0));
    await upload(d.id, BLACK, at(1));
    await runPlaybackChecks(at(1));
    await upload(d.id, BLACK, at(2));
    await runPlaybackChecks(at(2));
    const c = await prisma.devicePlaybackCheck.findFirstOrThrow({ where: { deviceId: d.id, rebootAt: null } });
    expect(c.result).toBe("inconclusive");
    expect((await prisma.device.findUniqueOrThrow({ where: { id: d.id } })).rebootRequestId).toBeNull();
    expect(mails[0].subject).toMatch(/^Nem játszik/);
  });
});
