"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { saveFile } from "@/server/storage/adapter";
import { probeVideo } from "@/server/creative-check/ffprobe";
import { generateRegistrationToken } from "@/server/signage/player-auth";

export type ActionResult = { ok: true } | { ok: false; error: string };

const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const MAX_SIZE_BYTES = 200 * 1024 * 1024;
const REGISTRATION_TOKEN_TTL_DAYS = 7;

/**
 * Uploads an advertising creative into the media library.
 *
 * Unlike the creative-check flow (server/creative-check/actions.ts), which
 * probes a file and then deletes it, this stores the file permanently — it is
 * what players download. ffprobe supplies the real dimensions/codec/fps rather
 * than trusting whatever the operator types.
 */
export async function uploadMediaAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const file = formData.get("file");
  const durationOverride = Number(formData.get("durationSec") ?? 0);

  if (!(file instanceof File)) return { ok: false, error: "Válasszon ki egy fájlt." };
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return { ok: false, error: "Csak MP4, MOV, WEBM videó vagy PNG/JPEG/WEBP kép tölthető fel." };
  }
  if (file.size > MAX_SIZE_BYTES) return { ok: false, error: "A fájl túl nagy (max. 200 MB)." };

  const buffer = Buffer.from(await file.arrayBuffer());

  let probe;
  try {
    probe = await probeVideo(buffer, file.name);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "A fájl nem elemezhető." };
  }

  const isImage = file.type.startsWith("image/");
  // A still has no intrinsic duration, so the operator must say how long it
  // should occupy its slot; video duration comes from the file itself.
  const durationSec = isImage ? Math.trunc(durationOverride) : probe.durationSec;
  if (isImage && (!Number.isFinite(durationSec) || durationSec <= 0)) {
    return { ok: false, error: "Képnél adja meg a lejátszási hosszt másodpercben." };
  }

  const { storagePath, contentHash } = await saveFile("media", buffer, file.name);

  // Content-addressed storage means an identical re-upload is already on disk;
  // point the operator at the existing row rather than creating a duplicate.
  const existing = await prisma.mediaAsset.findUnique({ where: { contentHash } });
  if (existing) return { ok: false, error: `Ez a fájl már fel van töltve: ${existing.filename}` };

  const asset = await prisma.mediaAsset.create({
    data: {
      filename: file.name,
      contentHash,
      mimeType: file.type,
      sizeBytes: file.size,
      storagePath,
      mediaType: isImage ? "image" : "video",
      durationSec,
      widthPx: probe.widthPx,
      heightPx: probe.heightPx,
      codecName: probe.codecName,
      fps: probe.fps,
      uploadedById: actor.id,
    },
  });

  await writeAuditLog({ userId: actor.id, action: "create", entityType: "MediaAsset", entityId: asset.id });
  revalidatePath("/mediatar");
  return { ok: true };
}

/**
 * Deletes a creative. Refused while anything still references it — a player
 * mid-loop would otherwise start 404-ing on its next download.
 */
export async function deleteMediaAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");

  const asset = await prisma.mediaAsset.findUnique({
    where: { id },
    include: {
      bookings: { where: { status: { not: "cancelled" } }, select: { id: true } },
      fallbackForNetworks: { select: { name: true } },
    },
  });
  if (!asset) return { ok: false, error: "Nincs ilyen médiaelem." };

  if (asset.bookings.length > 0) {
    return { ok: false, error: `Nem törölhető: ${asset.bookings.length} aktív foglaláshoz van rendelve.` };
  }
  if (asset.fallbackForNetworks.length > 0) {
    return {
      ok: false,
      error: `Nem törölhető: tartalék kreatív a(z) ${asset.fallbackForNetworks.map((n) => n.name).join(", ")} hálózaton.`,
    };
  }

  // The row goes; the file stays on disk. Play logs may still reference this
  // asset id as evidence, and the file is small and content-addressed.
  await prisma.mediaAsset.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "MediaAsset", entityId: id });
  revalidatePath("/mediatar");
  return { ok: true };
}

/** Sets (or clears, with an empty value) the house creative played on a network's unsold slots. */
export async function setNetworkFallbackMediaAction(networkId: string, mediaAssetId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const network = await prisma.network.findUnique({ where: { id: networkId } });
  if (!network) return { ok: false, error: "Nincs ilyen hálózat." };

  const value = mediaAssetId || null;
  if (value && !(await prisma.mediaAsset.findUnique({ where: { id: value } }))) {
    return { ok: false, error: "Nincs ilyen médiaelem." };
  }

  await prisma.network.update({ where: { id: networkId }, data: { fallbackMediaAssetId: value } });
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Network", entityId: networkId });
  revalidatePath("/mediatar");
  revalidatePath("/torzsadatok");
  return { ok: true };
}

/**
 * Issues a fresh registration token for a screen. Any previously issued token
 * is replaced, and an already-registered player is left running until it is
 * explicitly revoked — re-provisioning must not knock a live screen off air.
 */
export async function issueRegistrationTokenAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };

  await prisma.device.update({
    where: { id: deviceId },
    data: {
      registrationToken: generateRegistrationToken(),
      registrationTokenExpiresAt: new Date(Date.now() + REGISTRATION_TOKEN_TTL_DAYS * 24 * 3600_000),
      registrationTokenUsedAt: null,
    },
  });

  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Device", entityId: deviceId });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/**
 * Revokes a player's credential. The device keeps its inventory record and its
 * play history; it simply stops being able to call the API until re-registered.
 */
export async function revokePlayerAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };

  await prisma.device.update({
    where: { id: deviceId },
    data: { playerSecretHash: null, registeredAt: null, lastPlaylistVersion: null },
  });

  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Device", entityId: deviceId });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/** Reveals a pending registration token so the operator can transfer it to the screen. */
export async function getRegistrationTokenAction(
  deviceId: string,
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device?.registrationToken || device.registrationTokenUsedAt) {
    return { ok: false, error: "Nincs érvényes, felhasználatlan regisztrációs token." };
  }
  return { ok: true, token: device.registrationToken };
}
