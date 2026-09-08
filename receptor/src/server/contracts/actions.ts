"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import { revalidateMasterData } from "@/lib/revalidate-masterdata";
import { describeDeleteBlockers } from "@/lib/delete-guard";
import { saveFile } from "@/server/storage/adapter";
import { landlordSchema, frameworkContractSchema, locationAgreementSchema } from "@/server/contracts/schemas";
import { checkLocationActivation, checkLocationClosure } from "@/server/contracts/queries";

export type ActionResult = { ok: true } | { ok: false; error: string };

function formToRecord(formData: FormData): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) record[key] = value;
  return record;
}

// ── Bérbeadó ────────────────────────────────────────────────────────────

export async function createLandlordAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = landlordSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const landlord = await prisma.landlord.create({
    data: {
      name: parsed.data.name,
      taxId: parsed.data.taxId || null,
      address: parsed.data.address || null,
      contactName: parsed.data.contactName || null,
      contactEmail: parsed.data.contactEmail || null,
      contactPhone: parsed.data.contactPhone || null,
      notes: parsed.data.notes || null,
    },
  });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Landlord", entityId: landlord.id });
  revalidateMasterData();
  return { ok: true };
}

export async function updateLandlordAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = landlordSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.landlord.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen bérbeadó." };

  const data = {
    name: parsed.data.name,
    taxId: parsed.data.taxId || null,
    address: parsed.data.address || null,
    contactName: parsed.data.contactName || null,
    contactEmail: parsed.data.contactEmail || null,
    contactPhone: parsed.data.contactPhone || null,
    notes: parsed.data.notes || null,
  };
  await prisma.landlord.update({ where: { id }, data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Landlord",
    entityId: id,
    changes: diffFields(before, data),
  });
  revalidateMasterData();
  return { ok: true };
}

// ── Keretszerződés ──────────────────────────────────────────────────────

export async function createFrameworkContractAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = frameworkContractSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  // Bérbeadónként pontosan egy keretszerződés van — megújításkor a meglévőt
  // kell szerkeszteni, nem újat felvenni.
  const existing = await prisma.frameworkContract.findUnique({ where: { landlordId: parsed.data.landlordId } });
  if (existing) return { ok: false, error: "Ennek a bérbeadónak már van keretszerződése — szerkessze azt megújításkor." };

  let signedPdfPath: string | null = null;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await saveFile("contracts", buffer, file.name);
    signedPdfPath = saved.storagePath;
  }

  const contract = await prisma.frameworkContract.create({ data: { ...parsed.data, signedPdfPath } });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "FrameworkContract", entityId: contract.id });
  revalidateMasterData();
  return { ok: true };
}

export async function updateFrameworkContractAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = frameworkContractSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.frameworkContract.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen keretszerződés." };

  let signedPdfPath = before.signedPdfPath;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await saveFile("contracts", buffer, file.name);
    signedPdfPath = saved.storagePath;
  }

  const data = { ...parsed.data, signedPdfPath };
  await prisma.frameworkContract.update({ where: { id }, data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "FrameworkContract",
    entityId: id,
    changes: diffFields(before, data),
  });
  revalidateMasterData();
  return { ok: true };
}

// ── Egyedi szerződés (helyszíni megállapodás) ──────────────────────────

export async function createLocationAgreementAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = locationAgreementSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  let signedPdfPath: string | null = null;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await saveFile("contracts", buffer, file.name);
    signedPdfPath = saved.storagePath;
  }

  const agreement = await prisma.locationAgreement.create({ data: { ...parsed.data, signedPdfPath } });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "LocationAgreement", entityId: agreement.id });
  revalidateMasterData();
  return { ok: true };
}

export async function updateLocationAgreementAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = locationAgreementSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.locationAgreement.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen egyedi szerződés." };

  let signedPdfPath = before.signedPdfPath;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await saveFile("contracts", buffer, file.name);
    signedPdfPath = saved.storagePath;
  }

  const data = { ...parsed.data, signedPdfPath };
  await prisma.locationAgreement.update({ where: { id }, data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "LocationAgreement",
    entityId: id,
    changes: diffFields(before, data),
  });
  revalidateMasterData();
  return { ok: true };
}

// ── Helyszín-életciklus ─────────────────────────────────────────────────

async function transitionLocationStatus(
  actorId: string,
  locationId: string,
  toStatus: string,
  reason: string | null,
  extra: Record<string, unknown> = {},
): Promise<ActionResult> {
  const location = await prisma.location.findUnique({ where: { id: locationId } });
  if (!location) return { ok: false, error: "Nincs ilyen helyszín." };

  await prisma.$transaction([
    prisma.location.update({ where: { id: locationId }, data: { status: toStatus, ...extra } }),
    prisma.locationStatusHistory.create({
      data: { locationId, fromStatus: location.status, toStatus, reason, changedById: actorId },
    }),
  ]);

  await writeAuditLog({
    userId: actorId,
    action: "update",
    entityType: "Location",
    entityId: locationId,
    changes: { status: { old: location.status, new: toStatus } },
  });
  revalidateMasterData();
  return { ok: true };
}

/**
 * REQ-M1-01: egy helyszín nem állítható "active"-ra, amíg bármelyik
 * kötelező mező vagy az aláírt PDF hiányzik (REQ-M1-02 kötelező tartalma).
 */
export async function activateLocationAction(locationId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");

  const check = await checkLocationActivation(locationId);
  if (!check.ok) {
    const reason =
      check.missing.length === 1 && check.missing[0] === "egyedi szerződés"
        ? "A helyszínhez nincs egyedi szerződés — előbb rögzítse."
        : `A helyszín nem aktiválható — hiányzó adat a szerződésben: ${check.missing.join(", ")}.`;
    return { ok: false, error: reason };
  }

  return transitionLocationStatus(actor.id, locationId, "active", null, { openedAt: new Date() });
}

export async function suspendLocationAction(locationId: string, reason: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  if (!reason.trim()) return { ok: false, error: "Adjon meg indoklást a felfüggesztéshez." };
  return transitionLocationStatus(actor.id, locationId, "suspended", reason);
}

/** REQ-M1-07: nem zárható le helyszín anélkül, hogy a pótlólagos-helyszín igény "opened" vagy "waived" ne legyen. */
export async function closeLocationAction(locationId: string, reason: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  if (!reason.trim()) return { ok: false, error: "Adjon meg indoklást a lezáráshoz." };

  const check = await checkLocationClosure(locationId);
  if (!check.ok) return { ok: false, error: check.reason };

  return transitionLocationStatus(actor.id, locationId, "closed", reason, { closedAt: new Date(), closureReason: reason });
}

export async function openAlternativeSiteClaimAction(locationId: string, notes: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const location = await prisma.location.findUnique({ where: { id: locationId } });
  if (!location) return { ok: false, error: "Nincs ilyen helyszín." };

  await prisma.location.update({
    where: { id: locationId },
    data: { alternativeSiteClaimStatus: "opened", alternativeSiteClaimNotes: notes || null },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Location",
    entityId: locationId,
    changes: { alternativeSiteClaimStatus: { old: location.alternativeSiteClaimStatus, new: "opened" } },
  });
  revalidateMasterData();
  return { ok: true };
}

export async function waiveAlternativeSiteClaimAction(locationId: string, notes: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const location = await prisma.location.findUnique({ where: { id: locationId } });
  if (!location) return { ok: false, error: "Nincs ilyen helyszín." };

  await prisma.location.update({
    where: { id: locationId },
    data: { alternativeSiteClaimStatus: "waived", alternativeSiteClaimNotes: notes || null },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Location",
    entityId: locationId,
    changes: { alternativeSiteClaimStatus: { old: location.alternativeSiteClaimStatus, new: "waived" } },
  });
  revalidateMasterData();
  return { ok: true };
}

export async function linkReplacementLocationAction(locationId: string, replacementLocationId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const location = await prisma.location.findUnique({ where: { id: locationId } });
  if (!location) return { ok: false, error: "Nincs ilyen helyszín." };

  await prisma.location.update({ where: { id: locationId }, data: { replacementLocationId } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Location",
    entityId: locationId,
    changes: { replacementLocationId: { old: location.replacementLocationId, new: replacementLocationId } },
  });
  revalidateMasterData();
  return { ok: true };
}

// ── Határidők ───────────────────────────────────────────────────────────

export async function resolveDeadlineAction(deadlineId: string, outcome: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  if (!outcome.trim()) return { ok: false, error: "Adjon meg egy kimenetelt." };

  const deadline = await prisma.deadline.findUnique({ where: { id: deadlineId } });
  if (!deadline) return { ok: false, error: "Nincs ilyen határidő." };

  await prisma.deadline.update({ where: { id: deadlineId }, data: { resolvedAt: new Date(), outcome } });
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Deadline", entityId: deadlineId });
  revalidatePath("/dashboard");
  return { ok: true };
}

// ── Törlés ──────────────────────────────────────────────────────────────

export async function deleteLandlordAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.landlord.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen bérbeadó." };

  const [contracts, payments] = await Promise.all([
    prisma.frameworkContract.count({ where: { landlordId: id } }),
    prisma.landlordPayment.count({ where: { landlordId: id } }),
  ]);

  const blocked = describeDeleteBlockers("bérbeadó", [
    { label: "keretszerződés", count: contracts },
    { label: "kifizetési kör", count: payments },
  ]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.landlord.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Landlord", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

export async function deleteFrameworkContractAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.frameworkContract.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen keretszerződés." };

  const agreements = await prisma.locationAgreement.count({ where: { frameworkContractId: id } });
  const blocked = describeDeleteBlockers("keretszerződés", [
    { label: "helyszíni megállapodás", count: agreements },
  ]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.frameworkContract.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "FrameworkContract", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

/**
 * Deletes a location agreement.
 *
 * Nothing references an agreement, but it is what activates a location, so a
 * live location would silently lose its legal basis. Refused while the location
 * is active — suspend or close it first, which is a decision with an audit
 * trail rather than a side effect of a delete.
 */
export async function deleteLocationAgreementAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.locationAgreement.findUnique({
    where: { id },
    include: { location: { select: { status: true, name: true } } },
  });
  if (!existing) return { ok: false, error: "Nincs ilyen helyszíni megállapodás." };

  if (existing.location.status === "active") {
    return {
      ok: false,
      error: `Nem törölhető: a(z) ${existing.location.name} helyszín aktív, ez a megállapodás adja a jogalapját. Előbb függessze fel vagy zárja le a helyszínt.`,
    };
  }

  await prisma.locationAgreement.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "LocationAgreement", entityId: id });
  revalidateMasterData();
  return { ok: true };
}
