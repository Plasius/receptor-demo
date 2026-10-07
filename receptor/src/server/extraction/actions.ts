"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { describeDeleteBlockers } from "@/lib/delete-guard";
import { saveFile } from "@/server/storage/adapter";
import { enqueueJob } from "@/server/jobs/queue";
import { writeCampaignScreens } from "@/server/booking/queries";
import { approveExtractionSchema, approveCostInvoiceSchema } from "@/server/extraction/schemas";

export type ActionResult = { ok: true } | { ok: false; error: string };

const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
const MAX_SIZE_BYTES = 20 * 1024 * 1024;

const ALLOWED_PURPOSES = new Set(["sales_contract", "cost_invoice"]);

export async function uploadDocumentAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageDocuments");
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, error: "Válasszon ki egy fájlt." };
  }
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return { ok: false, error: "Csak PDF, PNG, JPEG vagy WEBP fájl tölthető fel." };
  }
  if (file.size > MAX_SIZE_BYTES) {
    return { ok: false, error: "A fájl túl nagy (max. 20 MB)." };
  }
  const purposeRaw = String(formData.get("purpose") ?? "sales_contract");
  const purpose = ALLOWED_PURPOSES.has(purposeRaw) ? purposeRaw : "sales_contract";

  const buffer = Buffer.from(await file.arrayBuffer());
  const { storagePath, contentHash } = await saveFile("documents", buffer, file.name);

  const existing = await prisma.document.findUnique({ where: { contentHash } });
  if (existing) {
    return { ok: false, error: "Ez a dokumentum már fel van töltve." };
  }

  const document = await prisma.document.create({
    data: {
      filename: file.name,
      contentHash,
      mimeType: file.type,
      sizeBytes: file.size,
      storagePath,
      purpose,
      status: "queued",
      uploadedById: actor.id,
    },
  });

  await enqueueJob("extraction", { documentId: document.id });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Document", entityId: document.id });

  revalidatePath("/dokumentumok");
  return { ok: true };
}

export async function retryExtractionAction(documentId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageDocuments");
  const document = await prisma.document.findUnique({ where: { id: documentId } });
  if (!document) return { ok: false, error: "Nincs ilyen dokumentum." };

  await prisma.document.update({ where: { id: documentId }, data: { status: "queued" } });
  await enqueueJob("extraction", { documentId });
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Document", entityId: documentId });

  revalidatePath("/dokumentumok");
  return { ok: true };
}

/**
 * Kampányfelvétel jóváhagyása: dokumentum-kinyerésből (vagy manuálisan
 * kitöltött adatokból) létrehoz egy Kampányt, alatta a kiválasztott
 * hálózat-szegmensenként a foglalásokat. Ha az ügyfél nem található meg a
 * törzsadatban (`clientId === null`), a kinyert névvel/adószámmal
 * automatikusan létrejön — ez a "Bizonytalan/hiányos adat esetén manuális
 * jóváhagyási lépés javasolt" elv szerint még mindig emberi jóváhagyás UTÁN
 * történik, csak a kézi ügyfél-előrögzítést spórolja meg.
 * Bevételi FinanceEntry itt szándékosan NEM jön létre — azt a havi
 * automatikus kampány-számlázás job hozza létre, hónapról hónapra, csak
 * azokra a hónapokra, amikor a kampánynak ténylegesen volt aktív slotja.
 */
export async function approveExtractionAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageDocuments");
  const parsed = approveExtractionSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  const data = parsed.data;

  try {
    const campaignId = await prisma.$transaction(async (tx) => {
      const document = await tx.document.findUnique({ where: { id: data.documentId } });
      if (!document) throw new Error("Nincs ilyen dokumentum.");

      let clientId = data.clientId;
      if (!clientId) {
        if (!data.clientName.trim()) throw new Error("Nincs megadva ügyfélnév az új ügyfél létrehozásához.");
        const existingByTaxId = data.clientTaxId
          ? await tx.client.findFirst({ where: { taxId: data.clientTaxId } })
          : null;
        const client =
          existingByTaxId ??
          (await tx.client.create({ data: { name: data.clientName.trim(), taxId: data.clientTaxId } }));
        clientId = client.id;
      }

      // Campaign = booking: every spot of every segment is its own campaign
      // (one spot per loop each). The first one carries the source document.
      const total = data.segments.reduce((sum, seg) => sum + seg.spots, 0);
      let firstCampaignId: string | null = null;
      let n = 0;
      for (const segment of data.segments) {
        const network = await tx.network.findUnique({ where: { id: segment.networkId } });
        if (!network) throw new Error("Nincs ilyen hálózat.");

        const locationIds =
          segment.locationIds.length > 0
            ? segment.locationIds
            : (
                await tx.location.findMany({
                  where: { networkId: network.id, status: { not: "closed" } },
                  select: { id: true },
                })
              ).map((l) => l.id);

        // Later spots see the earlier ones in this transaction, so every spot
        // lands on a different slot of each screen.
        const perSpotPriceMinor = Math.round(segment.priceMinorTotal / segment.spots);
        for (let i = 0; i < segment.spots; i++) {
          n++;
          const campaign: { id: string; networkId: string; startDate: Date; endDate: Date; status: string } =
            await tx.campaign.create({
              data: {
                clientId,
                networkId: segment.networkId,
                documentId: firstCampaignId ? null : data.documentId,
                title: total > 1 ? `${data.title} (${n})` : data.title,
                startDate: segment.startDate,
                endDate: segment.endDate,
                status: data.status,
                priceMinor: perSpotPriceMinor,
                createdById: actor.id,
              },
            });
          firstCampaignId ??= campaign.id;
          await writeCampaignScreens(tx, campaign, locationIds);
        }
      }
      if (!firstCampaignId) throw new Error("Nincs egyetlen szegmens sem.");

      await tx.document.update({ where: { id: data.documentId }, data: { status: "approved" } });

      return firstCampaignId;
    });

    await writeAuditLog({ userId: actor.id, action: "create", entityType: "Campaign", entityId: campaignId });

    revalidatePath("/dokumentumok");
    revalidatePath("/kampanyok");
    revalidatePath("/foglaltsag");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba." };
  }
}

export async function approveCostInvoiceAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageDocuments");
  const parsed = approveCostInvoiceSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  const data = parsed.data;

  try {
    const document = await prisma.document.findUnique({ where: { id: data.documentId } });
    if (!document) return { ok: false, error: "Nincs ilyen dokumentum." };

    const financeEntry = await prisma.financeEntry.create({
      data: {
        type: "expense",
        amountMinor: data.amountMinor,
        vatRate: data.vatRate,
        date: data.date,
        description: data.description,
        categoryId: data.categoryId,
        networkId: data.networkId || null,
        documentId: data.documentId,
        createdById: actor.id,
      },
    });

    await prisma.document.update({ where: { id: data.documentId }, data: { status: "approved" } });

    await writeAuditLog({ userId: actor.id, action: "create", entityType: "FinanceEntry", entityId: financeEntry.id });

    revalidatePath("/dokumentumok");
    revalidatePath("/penzugy");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba." };
  }
}

/**
 * Deletes an uploaded document.
 *
 * Extraction runs cascade — they are attempts at reading this file and mean
 * nothing without it. Anything the document was turned into blocks: a campaign
 * or a cost entry cites it as its source, and a source document is what a later
 * dispute is checked against.
 *
 * The stored file is left on disk. It is content-hash addressed and small, and
 * an orphaned blob is cheaper than a delete that cannot be undone.
 */
export async function deleteDocumentAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageDocuments");
  const existing = await prisma.document.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen dokumentum." };

  const [campaigns, financeEntries, deviceCapex] = await Promise.all([
    prisma.campaign.count({ where: { documentId: id } }),
    prisma.financeEntry.count({ where: { documentId: id } }),
    // SetNull in the schema, so this would not fail — but it would quietly
    // detach a supplier invoice from an asset's book value, so refuse instead.
    prisma.deviceCapex.count({ where: { supplierDocumentId: id } }),
  ]);

  const blocked = describeDeleteBlockers("dokumentum", [
    { label: "kampány", count: campaigns },
    { label: "pénzügyi tétel", count: financeEntries },
    { label: "beruházási tétel", count: deviceCapex },
  ]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.document.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Document", entityId: id });
  revalidatePath("/dokumentumok");
  return { ok: true };
}
