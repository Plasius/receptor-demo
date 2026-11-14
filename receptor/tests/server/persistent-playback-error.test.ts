import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

const mails: { subject: string }[] = [];
vi.mock("@/server/mail/send", () => ({
  mailEnabled: () => true,
  sendMail: async (m: { subject: string }) => {
    mails.push(m);
    return true;
  },
}));
vi.mock("@/server/push/send", () => ({ sendPush: async () => 1 }));

const { checkPersistentPlaybackErrors } = await import("@/server/signage/playback-alerts");
const { isPersistentPlaybackError } = await import("@/lib/playback-error");

const MIN = 60_000;
const now = new Date(Date.now() + 420 * 24 * 60 * MIN);

async function screen(errorSinceMin: number | null, error: string | null = "NOTHING_RENDERED: slot 0") {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const d = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
  return prisma.device.update({
    where: { id: d.id },
    data: {
      lastSeenAt: now,
      lastPlaybackError: error,
      playbackErrorSince: errorSinceMin === null ? null : new Date(now.getTime() - errorSinceMin * MIN),
    },
  });
}

beforeEach(() => {
  mails.length = 0;
});

describe("persistent playback error", () => {
  it("counts only from 2 hours", () => {
    expect(isPersistentPlaybackError(new Date(now.getTime() - 119 * MIN), now)).toBe(false);
    expect(isPersistentPlaybackError(new Date(now.getTime() - 120 * MIN), now)).toBe(true);
    expect(isPersistentPlaybackError(null, now)).toBe(false);
  });

  it("alerts once after 2 h, never for a short stall, and sends an all-clear", async () => {
    const short = await screen(20);
    const long = await screen(150);
    await checkPersistentPlaybackErrors(now, ["a@example.hu"]);
    await checkPersistentPlaybackErrors(new Date(now.getTime() + 5 * MIN), ["a@example.hu"]);
    const subjects = mails.map((m) => m.subject);
    expect(subjects.filter((s) => s.startsWith("Tartós lejátszási hiba") && s.includes(long.assetId))).toHaveLength(1);
    expect(subjects.some((s) => s.includes(short.assetId))).toBe(false);

    await prisma.device.update({ where: { id: long.id }, data: { lastPlaybackError: null, playbackErrorSince: null } });
    await checkPersistentPlaybackErrors(new Date(now.getTime() + 10 * MIN), ["a@example.hu"]);
    expect(mails.some((m) => m.subject.startsWith("Rendben") && m.subject.includes(long.assetId))).toBe(true);
    expect(await prisma.deviceAlert.count({ where: { deviceId: long.id, kind: "playback_error_persistent", closedAt: null } })).toBe(0);
  });
});
