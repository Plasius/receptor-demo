"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { saveFile } from "@/server/storage/adapter";
import { enqueueJob } from "@/server/jobs/queue";
import { findConflictingBooking } from "@/server/booking/queries";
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

function formToArrayAwareRecord(formData: FormData): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) {
    if (key === "slotIndices") {
      (record[key] as unknown[] | undefined) ??= [];
      (record[key] as unknown[]).push(value);
    } else {
      record[key] = value;
    }
  }
  return record;
}

export async function approveExtractionAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageDocuments");
  const parsed = approveExtractionSchema.safeParse(formToArrayAwareRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  const data = parsed.data;

  try {
    const contractId = await prisma.$transaction(async (tx) => {
      const document = await tx.document.findUnique({ where: { id: data.documentId } });
      if (!document) throw new Error("Nincs ilyen dokumentum.");

      const network = await tx.network.findUnique({ where: { id: data.networkId } });
      if (!network) throw new Error("Nincs ilyen hálózat.");

      for (const slotIndex of data.slotIndices) {
        if (slotIndex >= network.slotCount) {
          throw new Error(`Érvénytelen slot: a hálózaton csak ${network.slotCount} slot van.`);
        }
        const conflict = await findConflictingBooking(tx, {
          networkId: data.networkId,
          slotIndex,
          startDate: data.startDate,
          endDate: data.endDate,
        });
        if (conflict) {
          throw new Error(
            `Ütközés: a(z) ${slotIndex + 1}. slot ebben az időszakban már foglalt (${conflict.client.name}, ${conflict.mediaName}).`,
          );
        }
      }

      const contract = await tx.contract.create({
        data: {
          clientId: data.clientId,
          networkId: data.networkId,
          documentId: data.documentId,
          title: data.mediaName,
          startDate: data.startDate,
          endDate: data.endDate,
          invoicingSchedule: data.invoicingSchedule,
          status: "active",
        },
      });

      const perSlotPriceMinor = Math.round(data.netAmountMinor / data.slotIndices.length);
      for (const slotIndex of data.slotIndices) {
        await tx.booking.create({
          data: {
            networkId: data.networkId,
            slotIndex,
            startDate: data.startDate,
            endDate: data.endDate,
            mediaName: data.mediaName,
            clientId: data.clientId,
            contractId: contract.id,
            priceMinor: perSlotPriceMinor,
            status: "confirmed",
            createdById: actor.id,
          },
        });
      }

      await tx.financeEntry.create({
        data: {
          type: "income",
          amountMinor: data.netAmountMinor,
          vatRate: data.vatRate,
          date: data.startDate,
          description: `Szerződés: ${data.mediaName}`,
          networkId: data.networkId,
          clientId: data.clientId,
          contractId: contract.id,
          createdById: actor.id,
        },
      });

      await tx.document.update({ where: { id: data.documentId }, data: { status: "approved" } });

      return contract.id;
    });

    await writeAuditLog({ userId: actor.id, action: "create", entityType: "Contract", entityId: contractId });

    revalidatePath("/dokumentumok");
    revalidatePath("/foglaltsag");
    revalidatePath("/penzugy");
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
