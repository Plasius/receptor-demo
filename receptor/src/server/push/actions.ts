"use server";

import { headers } from "next/headers";
import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { pushEnabled, sendPush } from "@/server/push/send";
import { getsFleetAlerts } from "@/lib/roles";

/**
 * The signed-in user's own push subscriptions (this phone). Any CMS role may
 * turn notifications on for itself — it changes no business data, so the
 * read-only field staff can use it too.
 */

type Result = { ok: true } | { ok: false; error: string };
type SubscriptionJson = { endpoint?: string; keys?: { p256dh?: string; auth?: string } };

function deviceLabel(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X/.test(ua)) return "Mac";
  return "Böngésző";
}

export async function savePushSubscriptionAction(sub: SubscriptionJson): Promise<Result> {
  const user = await requireUser();
  if (!getsFleetAlerts(user.role)) return { ok: false, error: "Ennek a fióknak nincsenek riasztásai." };
  if (!pushEnabled()) return { ok: false, error: "Ezen a szerveren nincs push értesítés beállítva." };
  const endpoint = sub.endpoint ?? "";
  const p256dh = sub.keys?.p256dh ?? "";
  const auth = sub.keys?.auth ?? "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
    return { ok: false, error: "Érvénytelen feliratkozás." };
  }
  const label = deviceLabel((await headers()).get("user-agent") ?? "");
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { userId: user.id, endpoint, p256dh, auth, label },
    update: { userId: user.id, p256dh, auth, label },
  });
  await writeAuditLog({ userId: user.id, action: "create", entityType: "PushSubscription", entityId: label });
  return { ok: true };
}

export async function removePushSubscriptionAction(endpoint: string): Promise<Result> {
  const user = await requireUser();
  await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: user.id } });
  return { ok: true };
}

export async function sendTestPushAction(): Promise<Result> {
  const user = await requireUser();
  const sent = await sendPush(
    { title: "Receptor — teszt értesítés", body: "Ha ezt látod, a riasztások ide is megérkeznek.", url: "/telefon", tag: "test" },
    [user.id],
  );
  return sent > 0 ? { ok: true } : { ok: false, error: "Nem sikerült elküldeni (nincs feliratkozott eszköz?)." };
}
