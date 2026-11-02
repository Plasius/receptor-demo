import "server-only";
import webpush from "web-push";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";

/**
 * Push notifications to the installed phone app (public/sw.js), alongside the
 * alert e-mails. Same guard as e-mail: only production has the VAPID keys, and
 * staging — a copy of the production database, subscriptions included — never
 * sends, even if keys were set.
 */

export type PushMessage = { title: string; body: string; url?: string; tag?: string };

export function pushEnabled(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) && process.env.RECEPTOR_ENV !== "staging";
}

/** The public key the browser subscribes with, or null where push is off. */
export function pushPublicKey(): string | null {
  return pushEnabled() ? process.env.VAPID_PUBLIC_KEY! : null;
}

let configured = false;
function configure() {
  if (configured) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? "mailto:noreply@example.com",
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  configured = true;
}

/**
 * Sends to every subscription of the given users (default: every active CMS
 * login — partner logins never get pushes). Gone subscriptions (404/410) are
 * removed. Never throws; returns how many devices accepted it.
 */
export async function sendPush(message: PushMessage, userIds?: string[]): Promise<number> {
  if (!pushEnabled()) {
    logger.info({ title: message.title }, "push nem küldve (nincs VAPID kulcs / staging)");
    return 0;
  }
  configure();
  const subs = await prisma.pushSubscription.findMany({
    where: userIds ? { userId: { in: userIds } } : { user: { active: true, partnerId: null, role: { not: "fieldstaff" } } },
  });
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(message),
        { TTL: 6 * 3600, urgency: "high" },
      );
      await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastSentAt: new Date() } });
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
      } else {
        logger.warn({ err: e, subscription: s.id }, "push küldési hiba");
      }
    }
  }
  return sent;
}
