"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { describeDeleteBlockers } from "@/lib/delete-guard";
import { CAMPAIGN_STATUSES } from "@/server/extraction/schemas";
import { checkCampaignApproval } from "@/server/campaign/queries";
import { toDateOnly } from "@/lib/dates";

export type ActionResult = { ok: true } | { ok: false; error: string };

/** 4-szem elv: a jóváhagyó nem lehet azonos a kampányt felvevő (createdById) felhasználóval. */
export async function approveCampaignAction(campaignId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };

  const check = checkCampaignApproval(campaign, actor.id);
  if (!check.ok) return { ok: false, error: check.reason };

  await prisma.campaign.update({
    where: { id: campaignId },
    data: { approvalStatus: "approved", approvedById: actor.id, approvedAt: new Date() },
  });
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Campaign", entityId: campaignId });
  revalidatePath("/kampanyok");
  return { ok: true };
}

/** REQ-M4-08: az első tényleges közzététel dátumának rögzítése — ez nyitja meg a számla-kiállítási kaput és indítja a proof-of-play emlékeztetőt. */
export async function setFirstPublicationDateAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const campaignId = String(formData.get("campaignId") ?? "");
  const dateRaw = String(formData.get("firstPublicationDate") ?? "");
  if (!campaignId || !dateRaw) return { ok: false, error: "Adja meg az első közzététel dátumát." };

  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };

  const firstPublicationDate = toDateOnly(dateRaw);
  await prisma.campaign.update({ where: { id: campaignId }, data: { firstPublicationDate } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { firstPublicationDate: { old: campaign.firstPublicationDate, new: firstPublicationDate } },
  });
  revalidatePath("/kampanyok");
  return { ok: true };
}

/** Igazoló kép elküldve — a "dont record by whom it was sent" döntés szerint csak az időpontot rögzítjük. */
export async function recordProofSentAction(campaignId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };
  if (!campaign.firstPublicationDate) {
    return { ok: false, error: "Előbb rögzítse az első közzététel dátumát." };
  }
  if (campaign.proofSentAt) return { ok: false, error: "Az igazoló kép már el van küldve." };

  await prisma.campaign.update({ where: { id: campaignId }, data: { proofSentAt: new Date() } });
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Campaign", entityId: campaignId });
  revalidatePath("/kampanyok");
  return { ok: true };
}

/** Kifejezett elfogadás/kifogás rögzítése — a 2 munkanapos automatikus lezárás előtt. */
export async function recordAcceptanceAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const campaignId = String(formData.get("campaignId") ?? "");
  const acceptanceStatus = String(formData.get("acceptanceStatus") ?? "");
  if (!["accepted", "objected"].includes(acceptanceStatus)) return { ok: false, error: "Érvénytelen státusz." };

  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };
  if (campaign.acceptanceStatus !== "pending") return { ok: false, error: "Ez a döntés már meg van hozva." };

  await prisma.campaign.update({ where: { id: campaignId }, data: { acceptanceStatus } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { acceptanceStatus: { old: "pending", new: acceptanceStatus } },
  });
  revalidatePath("/kampanyok");
  return { ok: true };
}

export async function updateCampaignStatusAction(campaignId: string, status: string): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  if (!(CAMPAIGN_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: "Érvénytelen státusz." };
  }

  const before = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!before) return { ok: false, error: "Nincs ilyen kampány." };

  await prisma.campaign.update({ where: { id: campaignId }, data: { status } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { status: { old: before.status, new: status } },
  });

  revalidatePath("/kampanyok");
  return { ok: true };
}

/**
 * Deletes a campaign.
 *
 * Its play aggregates cascade, but every independently meaningful child blocks:
 * an invoice or a raw play log means the campaign really ran, and a campaign
 * that ran is answered with a status change, not a delete.
 */
export async function deleteCampaignAction(campaignId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const existing = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!existing) return { ok: false, error: "Nincs ilyen kampány." };

  const [bookings, invoices, financeEntries, playLogs] = await Promise.all([
    prisma.booking.count({ where: { campaignId } }),
    prisma.invoice.count({ where: { campaignId } }),
    prisma.financeEntry.count({ where: { campaignId } }),
    prisma.playLog.count({ where: { campaignId } }),
  ]);

  const blocked = describeDeleteBlockers("kampány", [
    { label: "foglalás", count: bookings },
    { label: "számla", count: invoices },
    { label: "pénzügyi tétel", count: financeEntries },
    { label: "lejátszási napló", count: playLogs },
  ]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.campaign.delete({ where: { id: campaignId } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Campaign", entityId: campaignId });
  revalidatePath("/kampanyok");
  return { ok: true };
}
