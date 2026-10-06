"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission, requireUser } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { revalidateMasterData } from "@/lib/revalidate-masterdata";
import { saveFile } from "@/server/storage/adapter";
import { probeVideo } from "@/server/creative-check/ffprobe";
import { randomUUID } from "node:crypto";
import {
  INFO_MEDIA_TYPE,
  INFO_MIME_TYPE,
  INFO_NOMINAL_HEIGHT,
  INFO_NOMINAL_WIDTH,
  INFO_QR_URL,
  infoConfigSchema,
} from "@/server/info/config";
import { generateRegistrationToken } from "@/server/signage/player-auth";
import { monthRange } from "@/lib/dates";
import {
  getActiveBookingsForLocation,
  buildPlaylistSlots,
  hashPlaylist,
  computePlaysPerHourPerSlot,
  SIMULATED_PLAY_MARKER,
  pendingScreenshotRequestId,
} from "@/server/signage/queries";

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
 * Creates an info screen: a creative the player draws from its built-in
 * template plus the live feed (server/info). Its stored "file" is the
 * template config, so the content hash — and thus the playlist version —
 * changes only when the config does, never when the live data does.
 */
export async function createInfoScreenAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const panels = formData.getAll("panels").map(String);
  const withQr = panels.includes("qr");
  const parsed = infoConfigSchema.safeParse({
    template: "budapest-info",
    version: 1,
    title: formData.get("title"),
    panels,
    qr: withQr ? { url: INFO_QR_URL, label: formData.get("qrLabel") || "Hirdessen nálunk" } : null,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen beállítás." };

  const config = parsed.data;
  const buffer = Buffer.from(JSON.stringify(config));
  const { storagePath, contentHash } = await saveFile("media", buffer, "info.json");
  const existing = await prisma.mediaAsset.findUnique({ where: { contentHash } });
  if (existing) return { ok: false, error: `Ugyanilyen infó képernyő már létezik: ${existing.filename}` };

  const asset = await prisma.mediaAsset.create({
    data: {
      filename: `Infó: ${config.title}`,
      contentHash,
      mimeType: INFO_MIME_TYPE,
      sizeBytes: buffer.length,
      storagePath,
      mediaType: INFO_MEDIA_TYPE,
      durationSec: 10,
      widthPx: INFO_NOMINAL_WIDTH,
      heightPx: INFO_NOMINAL_HEIGHT,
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
      // A media asset used inside a rotation list (Booking.bookingMedia) must
      // block deletion the same as the single-asset case — a hole mid-rotation
      // is a playout bug, not a graceful degradation.
      bookingMedia: {
        where: { booking: { status: { not: "cancelled" } } },
        select: { id: true },
      },
    },
  });
  if (!asset) return { ok: false, error: "Nincs ilyen médiaelem." };

  const referencingBookings = asset.bookings.length + asset.bookingMedia.length;
  if (referencingBookings > 0) {
    return { ok: false, error: `Nem törölhető: ${referencingBookings} aktív foglaláshoz van rendelve.` };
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
  revalidateMasterData();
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

/**
 * Development helper: makes a screen behave as though a real Android player
 * were reporting — a heartbeat plus hourly play logs for whatever its network
 * has booked so far this month.
 *
 * Exists so the backend can be exercised end to end before the player app is
 * written. Two deliberate guardrails, because this system's value rests on its
 * play data being trustworthy evidence:
 *
 *  1. It refuses to run in production. Proof of play underpins billing and the
 *     97% delivery guarantee; a button that manufactures it must not exist on
 *     a live deployment.
 *  2. Every row it writes carries externalRef = "SIMULATED", so fabricated data
 *     can always be told apart from what a real screen reported.
 */
export async function simulatePlayerReportAction(deviceId: string): Promise<ActionResult> {
  if (process.env.NODE_ENV === "production") {
    return { ok: false, error: "Szimuláció éles környezetben nem futtatható." };
  }
  const actor = await requirePermission("manageMasterData");

  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    include: { location: { include: { network: true } } },
  });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };

  const network = device.location.network;
  const now = new Date();
  const { start: monthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const loop = {
    slotCount: network.slotCount,
    slotDurationSec: network.slotDurationSec,
    programmaticSlotIndex: network.programmaticSlotIndex,
  };
  const slots = buildPlaylistSlots(loop, await getActiveBookingsForLocation(device.locationId, now), now);
  const playlistVersion = hashPlaylist(loop, slots);
  const perHour = Math.round(computePlaysPerHourPerSlot(network.slotCount, network.slotDurationSec));

  // Present as a registered, healthy player so the fleet view is coherent —
  // otherwise the row reads "not registered" while reporting telemetry.
  await prisma.device.update({
    where: { id: deviceId },
    data: {
      registeredAt: device.registeredAt ?? now,
      lastSeenAt: now,
      lastSeenIp: "127.0.0.1",
      playerAppVersion: "szimulátor",
      lastPlaylistVersion: playlistVersion,
      lastClockOffsetSec: 0,
      lastFreeStorageBytes: BigInt(12_884_901_888),
      lastFreeMemoryBytes: BigInt(512_000_000),
      lastUptimeSec: Math.floor((now.getTime() - monthStart.getTime()) / 1000),
      lastScreenOn: true,
      lastNetworkType: "wifi",
      lastPlaybackError: null,
    },
  });

  // One row per booked slot per completed hour so far this month, which is what
  // a real player would have uploaded by now.
  const booked = slots.filter((s) => s.kind === "direct");
  let written = 0;

  for (let hour = new Date(monthStart); hour < now; hour = new Date(hour.getTime() + 3_600_000)) {
    if (hour.getTime() + 3_600_000 > now.getTime()) break; // only completed hours
    for (const slot of booked) {
      const bookingId = slot.bookingId;
      const booking = bookingId ? await prisma.booking.findUnique({ where: { id: bookingId } }) : null;
      await prisma.playLog.upsert({
        where: {
          deviceId_slotIndex_hourStart: { deviceId, slotIndex: slot.slotIndex, hourStart: hour },
        },
        update: {},
        create: {
          deviceId,
          networkId: network.id,
          bookingId,
          campaignId: booking?.campaignId ?? null,
          mediaAssetId: slot.media?.id ?? null,
          slotIndex: slot.slotIndex,
          slotKind: "direct",
          externalRef: SIMULATED_PLAY_MARKER,
          hourStart: hour,
          // Slightly under a perfect loop, as a real screen would be.
          playCount: perHour - 2,
          playedMs: (perHour - 2) * network.slotDurationSec * 1000,
          errorCount: 0,
        },
      });
      written += 1;
    }
  }

  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Device", entityId: deviceId });
  revalidatePath("/lejatszok");
  revalidatePath("/kampanyok");

  return written === 0
    ? { ok: false, error: "Nincs mit jelenteni: ezen a hálózaton nincs aktív, kreatívval ellátott foglalás." }
    : { ok: true };
}

/**
 * Queues a screenshot command. Nothing is pushed: the device picks it up from
 * its next heartbeat (≤ ~60 s) and answers via POST /api/player/screenshot.
 * Raising a new request replaces any pending one.
 */
export async function requestScreenshotAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };
  if (!device.playerSecretHash) return { ok: false, error: "Az eszköz nincs regisztrálva." };

  await prisma.device.update({
    where: { id: deviceId },
    data: { screenshotRequestId: randomUUID(), screenshotRequestedAt: new Date() },
  });
  await writeAuditLog({ userId: actor.id, action: "update", entityType: "Device", entityId: deviceId });
  return { ok: true };
}

export type ScreenshotStatus = { capturedAt: string | null; pendingSince: string | null };

/** One-shot read for the dashboard dialog (on open / manual refresh) — never polled. */
export async function getScreenshotStatusAction(deviceId: string): Promise<ScreenshotStatus> {
  await requireUser();
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    select: { screenshotRequestId: true, screenshotRequestedAt: true, screenshot: { select: { capturedAt: true } } },
  });
  return {
    capturedAt: device?.screenshot?.capturedAt.toISOString() ?? null,
    pendingSince:
      device && pendingScreenshotRequestId(device) ? (device.screenshotRequestedAt as Date).toISOString() : null,
  };
}
