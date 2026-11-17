import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestCampaign, createTestClient, createTestMediaAsset } from "./fixtures";

const mails: { subject: string }[] = [];
vi.mock("@/server/mail/send", () => ({
  mailEnabled: () => true,
  sendMail: async (m: { subject: string }) => {
    mails.push(m);
    return true;
  },
}));
vi.mock("@/server/push/send", () => ({ sendPush: async () => 1 }));
vi.mock("@/server/signage/anti-theft", () => ({ getAlertSettings: async () => ({ recipients: ["a@example.hu"] }) }));

const { remindMissingCreatives } = await import("@/server/campaigns/creative-reminder");

const DAY = 24 * 60 * 60 * 1000;
// Far ahead so other test files' campaigns never fall in the window.
const now = new Date(Date.UTC(2031, 0, 10, 7));

beforeEach(() => {
  mails.length = 0;
});

describe("missing-creative reminder", () => {
  it("reminds once for a campaign without a creative starting within 3 days, not for one with a creative", async () => {
    const client = await createTestClient();
    const soon = await createTestCampaign({ clientId: client.id, startDate: new Date(now.getTime() + 2 * DAY), endDate: new Date(now.getTime() + 16 * DAY) });
    const later = await createTestCampaign({ clientId: client.id, startDate: new Date(now.getTime() + 10 * DAY), endDate: new Date(now.getTime() + 20 * DAY) });
    const withMedia = await createTestCampaign({ clientId: client.id, startDate: new Date(now.getTime() + DAY), endDate: new Date(now.getTime() + 9 * DAY) });
    const asset = await createTestMediaAsset();
    await prisma.campaign.update({ where: { id: withMedia.id }, data: { mediaAssetId: asset.id } });
    const cancelled = await createTestCampaign({ clientId: client.id, startDate: new Date(now.getTime() + DAY), endDate: new Date(now.getTime() + 9 * DAY), status: "cancelled" });

    await remindMissingCreatives(now);
    await remindMissingCreatives(new Date(now.getTime() + 60 * 60 * 1000));
    const subjects = mails.map((m) => m.subject);
    expect(subjects.filter((s) => s.includes(soon.title))).toHaveLength(1);
    expect(subjects.some((s) => s.includes(later.title) || s.includes(withMedia.title) || s.includes(cancelled.title))).toBe(false);
  });
});
