"use server";

import { unlink } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { saveFile } from "@/server/storage/adapter";
import { distanceMetres } from "@/lib/proof-photos";
import { prebuildCampaignExports } from "@/server/proof-photos/exports";
import { removeFromDrive } from "@/server/proof-photos/drive";

export type ProofActionResult = { ok: true } | { ok: false; error: string };

/** The phone page shrinks every photo to a JPEG before upload; this is only the ceiling. */
const MAX_BYTES = 15 * 1024 * 1024;

function imageType(bytes: Buffer): { mime: string; ext: string } | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: "image/jpeg", ext: ".jpg" };
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: "image/png", ext: ".png" };
  }
  return null;
}

function optionalNumber(value: FormDataEntryValue | null): number | null {
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Removes a stored photo file unless another row still points at it (files are named by content hash). */
async function removeFileIfUnused(storagePath: string): Promise<void> {
  const still = await prisma.campaignProofPhoto.count({ where: { storagePath, localRemovedAt: null } });
  if (still === 0) await unlink(storagePath).catch(() => {});
}

/**
 * Igazolókép upload from the phone page: one photo per screen per campaign;
 * a retake replaces the earlier one. The phone's position (if it gave one) is
 * stored with the distance to the site, as evidence that it was taken there.
 */
export async function uploadProofPhotoAction(formData: FormData): Promise<ProofActionResult> {
  const actor = await requirePermission("manageProofPhotos");
  const campaignId = String(formData.get("campaignId") ?? "");
  const locationId = String(formData.get("locationId") ?? "");
  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Nincs kép kiválasztva." };
  if (file.size > MAX_BYTES) return { ok: false, error: "A kép túl nagy (max. 15 MB)." };

  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, partnerId: null },
    include: { screens: { where: { locationId }, include: { location: true } } },
  });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };
  if (campaign.status === "cancelled") return { ok: false, error: "A kampányt lemondták." };
  const location = campaign.screens[0]?.location;
  if (!location) return { ok: false, error: "Ez a helyszín nem szerepel a kampányban." };

  const bytes = Buffer.from(await file.arrayBuffer());
  const type = imageType(bytes);
  if (!type) return { ok: false, error: "Csak JPEG vagy PNG kép tölthető fel." };

  // A picture chosen from the phone keeps no position: where the phone is now
  // says nothing about where the picture was taken.
  const source = formData.get("source") === "upload" ? "upload" : "camera";
  const lat = source === "upload" ? null : optionalNumber(formData.get("lat"));
  const lng = source === "upload" ? null : optionalNumber(formData.get("lng"));
  const accuracyM = optionalNumber(formData.get("accuracy"));
  const hasPosition = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const distanceM =
    hasPosition && location.latitude !== null && location.longitude !== null
      ? Math.round(distanceMetres({ lat, lng }, { lat: location.latitude, lng: location.longitude }))
      : null;

  const { storagePath } = await saveFile("proof-photos", bytes, `photo${type.ext}`);
  const previous = await prisma.campaignProofPhoto.findUnique({
    where: { campaignId_locationId: { campaignId, locationId } },
  });
  const data = {
    storagePath,
    mime: type.mime,
    sizeBytes: bytes.length,
    takenAt: new Date(),
    latitude: hasPosition ? lat : null,
    longitude: hasPosition ? lng : null,
    accuracyM: hasPosition ? accuracyM : null,
    distanceM,
    source,
    uploadedById: actor.id,
    // A new photo goes to Drive again (the scheduler copies it within minutes).
    drivePath: null,
    driveUploadedAt: null,
    localRemovedAt: null,
  };
  const photo = await prisma.campaignProofPhoto.upsert({
    where: { campaignId_locationId: { campaignId, locationId } },
    create: { campaignId, locationId, ...data },
    update: data,
  });
  if (previous && !previous.localRemovedAt && previous.storagePath !== storagePath) {
    await removeFileIfUnused(previous.storagePath);
  }
  if (previous) await removeFromDrive(previous.drivePath);

  await writeAuditLog({
    userId: actor.id,
    action: previous ? "update" : "create",
    entityType: "CampaignProofPhoto",
    entityId: photo.id,
    changes: {
      igazolokep: {
        old: previous ? previous.takenAt : null,
        new: `${campaign.title} · ${location.address ?? location.name}${source === "upload" ? " (feltöltött kép)" : ""}`,
      },
      ...(distanceM !== null ? { tavolsagM: { old: previous?.distanceM ?? null, new: distanceM } } : {}),
    },
  });
  revalidatePath("/igazolokep");
  revalidatePath("/kampanyok");
  // The last missing site done: build the ZIP and the deck now, so downloading them is instant.
  if (process.env.NODE_ENV !== "test") void prebuildCampaignExports(campaignId);
  return { ok: true };
}

/** „Nem kell igazolókép”: the campaign leaves the phone page (photos already taken are kept). */
export async function setProofPhotosNotNeededAction(campaignId: string, notNeeded: boolean): Promise<ProofActionResult> {
  const actor = await requirePermission("manageCampaigns");
  const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, partnerId: null } });
  if (!campaign) return { ok: false, error: "Nincs ilyen kampány." };
  await prisma.campaign.update({ where: { id: campaignId }, data: { proofPhotosNotNeeded: notNeeded } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { proofPhotosNotNeeded: { old: campaign.proofPhotosNotNeeded, new: notNeeded } },
  });
  revalidatePath("/igazolokep");
  revalidatePath("/kampanyok");
  return { ok: true };
}

/** Removes a photo taken for the wrong site or campaign. */
export async function deleteProofPhotoAction(photoId: string): Promise<ProofActionResult> {
  const actor = await requirePermission("manageProofPhotos");
  const photo = await prisma.campaignProofPhoto.findUnique({ where: { id: photoId }, include: { location: true } });
  if (!photo) return { ok: false, error: "Nincs ilyen kép." };
  await prisma.campaignProofPhoto.delete({ where: { id: photoId } });
  if (!photo.localRemovedAt) await removeFileIfUnused(photo.storagePath);
  await removeFromDrive(photo.drivePath);
  await writeAuditLog({
    userId: actor.id,
    action: "delete",
    entityType: "CampaignProofPhoto",
    entityId: photoId,
    changes: { igazolokep: { old: photo.location.address ?? photo.location.name, new: null } },
  });
  revalidatePath("/igazolokep");
  revalidatePath("/kampanyok");
  return { ok: true };
}
