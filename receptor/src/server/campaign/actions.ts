"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { CAMPAIGN_STATUSES } from "@/server/extraction/schemas";
import { campaignDeleteBlockedMessage, checkCampaignApproval } from "@/server/campaign/queries";
import { monthRange, toDateOnly } from "@/lib/dates";
import { refreshMonthInvoice } from "@/server/invoicing/issue";
import { saveFile } from "@/server/storage/adapter";
import { ACTIVE_CAMPAIGN_STATUSES, writeCampaignScreens } from "@/server/booking/queries";

export type ActionResult = { ok: true; warning?: string | null } | { ok: false; error: string };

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

  const before = await prisma.campaign.findUnique({ where: { id: campaignId }, include: { screens: true } });
  if (!before) return { ok: false, error: "Nincs ilyen kampány." };

  try {
    await prisma.$transaction(async (tx) => {
      const cancelledAt = status === "cancelled" ? (before.cancelledAt ?? new Date()) : null;
      const updated = await tx.campaign.update({ where: { id: campaignId }, data: { status, cancelledAt } });
      // Back on air (e.g. Lemondva → Visszaigazolt): its slots may have been sold
      // meanwhile, so re-check them — all or nothing, as on create.
      const wasActive = ACTIVE_CAMPAIGN_STATUSES.includes(before.status);
      if (!wasActive && ACTIVE_CAMPAIGN_STATUSES.includes(status)) {
        await writeCampaignScreens(
          tx,
          updated,
          before.screens.map((s) => s.locationId),
        );
      }
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba." };
  }

  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { status: { old: before.status, new: status } },
  });

  const now = new Date();
  const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
  const { warning } = await refreshMonthInvoice(campaignId, start, end);

  revalidatePath("/kampanyok");
  revalidatePath("/foglaltsag");
  return { ok: true, warning };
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

  const [invoices, financeEntries, playLogs] = await Promise.all([
    prisma.invoice.count({ where: { campaignId } }),
    prisma.financeEntry.count({ where: { campaignId } }),
    prisma.playLog.count({ where: { campaignId } }),
  ]);

  const blocked = campaignDeleteBlockedMessage(existing.status, { invoices, financeEntries, playLogs });
  if (blocked) return { ok: false, error: blocked };

  await prisma.campaign.delete({ where: { id: campaignId } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Campaign", entityId: campaignId });
  revalidatePath("/kampanyok");
  revalidatePath("/foglaltsag");
  return { ok: true };
}

const SIGNED_ORDER_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);
const SIGNED_ORDER_MAX_BYTES = 20 * 1024 * 1024;

/**
 * Keeps the client's signed order (scan or PDF) on the campaign. A new upload
 * replaces which copy the campaign points to; the earlier file stays stored.
 */
export async function uploadSignedOrderAction(campaignId: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Válasszon ki egy fájlt." };
  if (!SIGNED_ORDER_TYPES.has(file.type)) return { ok: false, error: "Csak PDF, JPEG vagy PNG tölthető fel." };
  if (file.size > SIGNED_ORDER_MAX_BYTES) return { ok: false, error: "A fájl túl nagy (max. 20 MB)." };

  const buffer = Buffer.from(await file.arrayBuffer());
  const { storagePath, contentHash } = await saveFile("documents", buffer, file.name);
  const document =
    (await prisma.document.findUnique({ where: { contentHash }, include: { campaign: true } })) ??
    (await prisma.document.create({
      data: {
        filename: file.name,
        contentHash,
        mimeType: file.type,
        sizeBytes: file.size,
        storagePath,
        purpose: "signed_order",
        status: "approved",
        uploadedById: actor.id,
      },
      include: { campaign: true },
    }));
  if (document.campaign && document.campaign.id !== campaignId) {
    return { ok: false, error: `Ez a fájl már a(z) „${document.campaign.title}” kampányhoz van feltöltve.` };
  }

  await prisma.campaign.update({ where: { id: campaignId }, data: { documentId: document.id } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { signedOrder: { old: campaign.documentId, new: document.id } },
  });
  revalidatePath("/kampanyok");
  return { ok: true };
}
