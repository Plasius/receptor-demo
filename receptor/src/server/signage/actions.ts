"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission, requireUser } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { readStoredFile, saveFile } from "@/server/storage/adapter";
import { probeVideo } from "@/server/creative-check/ffprobe";
import { FfmpegMissingError, stripAudio } from "@/server/creative-check/transcode";
import { enqueueRenditionJob } from "@/server/signage/renditions";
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
import { ACTIVE_CAMPAIGN_STATUSES } from "@/server/booking/queries";
import {
  resolveDevicePlaylist,
  computePlaysPerHourPerSlot,
  SIMULATED_PLAY_MARKER,
  pendingScreenshotRequestId,
} from "@/server/signage/queries";

/** `notice`: saved, with something the operator should know (e.g. the video was converted). */
export type ActionResult = { ok: true; notice?: string } | { ok: false; error: string };

const REGISTRATION_TOKEN_TTL_DAYS = 7;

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
 * Removes the audio track(s) of a video creative.
 *
 * The result is a NEW creative, not an edit in place: a creative's id must
 * keep its bytes forever (players cache files by id), so the silent copy gets
 * its own id and every campaign using the original is switched to it. The
 * original is kept only if it already has play history (proof of play points
 * at it); otherwise it is deleted.
 */
export async function removeAudioAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const asset = await prisma.mediaAsset.findUnique({ where: { id }, include: { _count: { select: { playLogs: true } } } });
  if (!asset) return { ok: false, error: "Nincs ilyen médiaelem." };
  if (asset.mediaType !== "video" || !asset.hasAudio) return { ok: false, error: "Ennek a kreatívnak nincs hangsávja." };

  let silent: Buffer;
  try {
    silent = await stripAudio(await readStoredFile(asset.storagePath), asset.filename);
  } catch (e) {
    if (e instanceof FfmpegMissingError) return { ok: false, error: "A szerveren nincs ffmpeg, a hangsáv nem távolítható el." };
    return { ok: false, error: e instanceof Error ? e.message : "A hangsáv eltávolítása nem sikerült." };
  }
  const probe = await probeVideo(silent, "silent.mp4");
  const filename = asset.filename.replace(/\.[^.]+$/, "") + " (hang nélkül).mp4";
  const { storagePath, contentHash } = await saveFile("media", silent, filename);

  const copy = await prisma.$transaction(async (tx) => {
    const existing = await tx.mediaAsset.findUnique({ where: { contentHash } });
    const target =
      existing ??
      (await tx.mediaAsset.create({
        data: {
          filename,
          contentHash,
          mimeType: "video/mp4",
          sizeBytes: silent.length,
          storagePath,
          mediaType: "video",
          durationSec: probe.durationSec,
          widthPx: probe.widthPx,
          heightPx: probe.heightPx,
          codecName: probe.codecName,
          fps: probe.fps,
          hasAudio: false,
          uploadedById: actor.id,
        },
      }));
    await tx.campaign.updateMany({ where: { mediaAssetId: id }, data: { mediaAssetId: target.id } });
    // A rotation list may already contain the silent copy; then the original just drops out.
    const rotations = await tx.campaignMedia.findMany({ where: { mediaAssetId: id } });
    for (const r of rotations) {
      const clash = await tx.campaignMedia.findFirst({ where: { campaignId: r.campaignId, mediaAssetId: target.id } });
      if (clash) await tx.campaignMedia.delete({ where: { id: r.id } });
      else await tx.campaignMedia.update({ where: { id: r.id }, data: { mediaAssetId: target.id } });
    }
    if (asset._count.playLogs === 0) await tx.mediaAsset.delete({ where: { id } });
    return target;
  });

  await enqueueRenditionJob(copy.id);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "MediaAsset",
    entityId: id,
    changes: { hangsáv: { old: asset.filename, new: copy.filename } },
  });
  revalidatePath("/mediatar");
  revalidatePath("/kampanyok");
  return { ok: true, notice: `Elkészült a hang nélküli változat (${copy.filename}); a kampányai már ezt játsszák.` };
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
      // Archived (ended) campaigns no longer download anything: they don't block.
      campaigns: { where: { status: { in: ACTIVE_CAMPAIGN_STATUSES }, endDate: { gt: new Date() } }, select: { id: true } },
      // A media asset used inside a rotation list (CampaignMedia) must block
      // deletion the same as the single-asset case — a hole mid-rotation is a
      // playout bug, not a graceful degradation.
      campaignMedia: {
        where: { campaign: { status: { in: ACTIVE_CAMPAIGN_STATUSES }, endDate: { gt: new Date() } } },
        select: { id: true },
      },
    },
  });
  if (!asset) return { ok: false, error: "Nincs ilyen médiaelem." };

  const referencing = asset.campaigns.length + asset.campaignMedia.length;
  if (referencing > 0) {
    return { ok: false, error: `Nem törölhető: ${referencing} futó kampányhoz van rendelve.` };
  }

  // The row goes; the file stays on disk. Play logs may still reference this
  // asset id as evidence, and the file is small and content-addressed.
  await prisma.mediaAsset.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "MediaAsset", entityId: id });
  revalidatePath("/mediatar");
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
  const { slots, playlistVersion } = await resolveDevicePlaylist(
    { locationId: device.locationId },
    loop,
    now,
  );
  // Plays per hour of the loop this screen really runs (empty slots dropped).
  const perHour = Math.round(computePlaysPerHourPerSlot(slots.length, network.slotDurationSec));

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
      await prisma.playLog.upsert({
        where: {
          deviceId_slotIndex_hourStart: { deviceId, slotIndex: slot.slotIndex, hourStart: hour },
        },
        update: {},
        create: {
          deviceId,
          networkId: network.id,
          campaignId: slot.campaignId,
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

/** Asks a screen for its log (heartbeat `uploadLog`). A newer request replaces a pending one. */
export async function requestPlayerLogAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };
  if (!device.playerSecretHash) return { ok: false, error: "Az eszköz nincs regisztrálva." };

  await prisma.device.update({
    where: { id: deviceId },
    data: { logRequestId: randomUUID(), logRequestedAt: new Date() },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: deviceId,
    changes: { naploKeres: { old: null, new: "kérve" } },
  });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/**
 * Queues a remote volume change (0–100 %) for a screen. It reaches the player
 * as a heartbeat `setVolume` command; a newer request replaces a pending one.
 * Lejátszók shows the level the player reports back, not this value, since a
 * technician can also change it on site with the remote.
 */
export async function setVolumeAction(deviceId: string, percent: number): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    return { ok: false, error: "A hangerő 0 és 100 közötti egész szám lehet." };
  }
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };
  if (!device.playerSecretHash) return { ok: false, error: "Az eszköz nincs regisztrálva." };

  await prisma.device.update({
    where: { id: deviceId },
    data: { volumeRequestId: randomUUID(), volumeRequestPercent: percent, volumeRequestedAt: new Date() },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: deviceId,
    changes: { hangerő: { old: device.audioPercent, new: percent } },
  });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/** Lowest brightness an operator can send, so a screen is never blacked out by a slip of the slider. */
const MIN_BRIGHTNESS_PERCENT = 10;

/**
 * Queues a remote brightness change (10–100 %) for a screen — the
 * `setBrightness` twin of setVolumeAction: delivered with the next heartbeat,
 * a newer request replaces a pending one, and Lejátszók shows the level the
 * player reports back.
 */
export async function setBrightnessAction(deviceId: string, percent: number): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  if (!Number.isInteger(percent) || percent < MIN_BRIGHTNESS_PERCENT || percent > 100) {
    return { ok: false, error: `A fényerő ${MIN_BRIGHTNESS_PERCENT} és 100 közötti egész szám lehet.` };
  }
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };
  if (!device.playerSecretHash) return { ok: false, error: "Az eszköz nincs regisztrálva." };

  await prisma.device.update({
    where: { id: deviceId },
    data: { brightnessRequestId: randomUUID(), brightnessRequestPercent: percent, brightnessRequestedAt: new Date() },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: deviceId,
    changes: { fényerő: { old: device.brightnessPercent, new: percent } },
  });
  revalidatePath("/lejatszok");
  return { ok: true };
}

/**
 * Queues a remote reboot (heartbeat `reboot`). The screen goes dark for about
 * a minute; the player confirms on its first heartbeat after coming back. A
 * newer request replaces a pending one. Never touches the device's credentials.
 */
export async function rebootDeviceAction(deviceId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const device = await prisma.device.findUnique({ where: { id: deviceId } });
  if (!device) return { ok: false, error: "Nincs ilyen eszköz." };
  if (!device.playerSecretHash) return { ok: false, error: "Az eszköz nincs regisztrálva." };

  await prisma.device.update({
    where: { id: deviceId },
    data: { rebootRequestId: randomUUID(), rebootRequestedAt: new Date() },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: deviceId,
    changes: { tavoliUjrainditas: { old: null, new: "kérve" } },
  });
  revalidatePath("/lejatszok");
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
