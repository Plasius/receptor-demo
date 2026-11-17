import "server-only";
import { prisma } from "@/server/db/client";
import { sendMail } from "@/server/mail/send";
import { sendPush } from "@/server/push/send";
import { getAlertSettings } from "@/server/signage/anti-theft";
import { ACTIVE_CAMPAIGN_STATUSES } from "@/lib/campaign-status";

/**
 * Campaigns can be booked from an order before the creative arrives (user, 2026-11-17): the
 * slot is held so the network can't be overbooked, and the playlist leaves it out until a
 * creative is added. This reminds once per campaign, 3 days before the start (or as soon as
 * it is noticed if it is already running), by mail and push to the alert recipients.
 * Partner videos always have their upload, so they never need it.
 */
export const REMINDER_DAYS_BEFORE = 3;

const dayFmt = new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", dateStyle: "medium" });
const url = () => `${process.env.APP_URL ?? "https://receptor.example.com"}/kampanyok`;

export async function remindMissingCreatives(now = new Date()): Promise<number> {
  const horizon = new Date(now.getTime() + REMINDER_DAYS_BEFORE * 24 * 60 * 60 * 1000);
  const due = await prisma.campaign.findMany({
    where: {
      partnerId: null,
      status: { in: ACTIVE_CAMPAIGN_STATUSES },
      noCreativeRemindedAt: null,
      mediaAssetId: null,
      media: { none: {} },
      startDate: { lte: horizon },
      endDate: { gt: now },
    },
    include: { client: true },
  });
  if (due.length === 0) return 0;
  const { recipients } = await getAlertSettings();
  for (const c of due) {
    const started = c.startDate <= now;
    const when = started ? "már fut" : `${dayFmt.format(c.startDate)}-án/én indul`;
    const text = `${c.title} (${c.client.name}) ${when}, de még nincs kreatívja — addig kimarad a lejátszásból. Töltsd fel, és add hozzá a kampányhoz.`;
    await sendMail(
      { to: recipients, subject: `Hiányzó kreatív: ${c.title}`, text: `${text}\n${url()}` },
      { type: "Campaign", id: c.id },
    );
    await sendPush({ title: `Hiányzó kreatív: ${c.title}`, body: text, url: "/kampanyok", tag: `creative-${c.id}` });
    await prisma.campaign.update({ where: { id: c.id }, data: { noCreativeRemindedAt: now } });
  }
  return due.length;
}
