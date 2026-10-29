"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { setSetting } from "@/server/settings/service";
import { mailEnabled, sendMail } from "@/server/mail/send";
import { getAlertSettings } from "@/server/signage/anti-theft";
import type { ActionResult } from "@/server/signage/actions";

/**
 * Lejátszók → Lopásvédelem. None of these touch device credentials: a screen
 * marked stolen keeps its key so it keeps calling home with its new IPs.
 */

/** "Elfogad": an expected provider change (e.g. router swap) joins the screen's baseline. */
export async function acceptNetworkAction(alertId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const alert = await prisma.deviceAlert.findUnique({ where: { id: alertId } });
  if (!alert || alert.kind !== "foreign_network" || alert.closedAt) return { ok: false, error: "Nincs ilyen nyitott riasztás." };
  const now = new Date();
  await prisma.$transaction([
    prisma.deviceNetworkSeen.upsert({
      where: { deviceId_asn: { deviceId: alert.deviceId, asn: alert.asn! } },
      create: { deviceId: alert.deviceId, asn: alert.asn!, provider: alert.provider ?? `AS${alert.asn}`, firstSeenAt: now, lastSeenAt: now },
      update: { lastSeenAt: now },
    }),
    prisma.deviceAlert.update({ where: { id: alertId }, data: { closedAt: now, resolution: "accepted", resolvedById: actor.id } }),
  ]);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: alert.deviceId,
    changes: { elfogadottHalozat: { old: null, new: alert.provider } },
  });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/** "Lopás": marks the screen stolen — its IP history is then kept for good. */
export async function markStolenAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };
  if (device.theftReportedAt) return { ok: true };
  const now = new Date();
  await prisma.$transaction([
    prisma.device.update({ where: { id: deviceId }, data: { theftReportedAt: now } }),
    prisma.deviceAlert.updateMany({
      where: { deviceId, closedAt: null },
      data: { closedAt: now, resolution: "theft", resolvedById: actor.id },
    }),
  ]);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: deviceId,
    changes: { lopasBejelentve: { old: null, new: now } },
  });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/** "Visszakerült": clears the stolen mark (the kept IP history then ages out normally). */
export async function clearStolenAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device?.theftReportedAt) return { ok: false, error: "Ez a képernyő nincs ellopottként jelölve." };
  await prisma.device.update({ where: { id: deviceId }, data: { theftReportedAt: null } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: deviceId,
    changes: { lopasBejelentve: { old: device.theftReportedAt, new: null } },
  });
  revalidatePath("/lejatszok");
  return { ok: true };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function saveAlertSettingsAction(input: {
  offlineMinutes: number;
  quietFrom: string;
  quietTo: string;
  recipients: string;
}): Promise<ActionResult> {
  const actor = await requirePermission("manageSettings");
  if (!Number.isInteger(input.offlineMinutes) || input.offlineMinutes < 5 || input.offlineMinutes > 24 * 60) {
    return { ok: false, error: "A küszöb 5 és 1440 perc közötti egész szám lehet." };
  }
  const quietFrom = input.quietFrom.trim();
  const quietTo = input.quietTo.trim();
  if ((quietFrom || quietTo) && !(HHMM.test(quietFrom) && HHMM.test(quietTo))) {
    return { ok: false, error: "A csendes időszak kezdete és vége ÓÓ:PP formátumú (pl. 22:00 és 06:00), vagy mindkettő üres." };
  }
  const recipients = input.recipients
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (recipients.length === 0) return { ok: false, error: "Adj meg legalább egy e-mail címet." };
  if (recipients.some((r) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r))) return { ok: false, error: "Hibás e-mail cím a címzettek között." };

  await setSetting("alerts.offlineMinutes", String(input.offlineMinutes));
  await setSetting("alerts.quietFrom", quietFrom);
  await setSetting("alerts.quietTo", quietTo);
  await setSetting("alerts.recipients", recipients.join(", "));
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Setting", entityId: "alerts" });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/** Sends a test mail to the alert recipients, so the SMTP setup can be checked. */
export async function sendTestAlertMailAction(): Promise<ActionResult> {
  const actor = await requirePermission("manageSettings");
  if (!mailEnabled()) {
    return { ok: false, error: "Ezen a szerveren nincs e-mail küldés beállítva (staging/fejlesztés, vagy hiányzik az SMTP_USER / SMTP_PASS)." };
  }
  const { recipients } = await getAlertSettings();
  const sent = await sendMail(
    { to: recipients, subject: "Receptor — teszt riasztás", text: "Ez egy teszt e-mail a Receptor lopásvédelmi riasztásaihoz. Ha megkaptad, a küldés működik." },
    { type: "Setting", id: "alerts" },
  );
  if (!sent) return { ok: false, error: "A küldés nem sikerült — részletek a szervernaplóban." };
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Setting", entityId: "alerts.testMail" });
  return { ok: true, notice: `Teszt e-mail elküldve: ${recipients.join(", ")}` };
}
