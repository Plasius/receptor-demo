import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice, clientIpFrom } from "@/server/signage/player-auth";
import { heartbeatRequestSchema } from "@/server/signage/schemas";
import {
  resolveDevicePlaylist,
  pendingScreenshotRequestId,
  pendingVolumeCommand,
  pendingBrightnessCommand,
  pendingRebootCommand,
  SCREENSHOT_WIDTH_PX,
  SCREENSHOT_HEIGHT_PX,
} from "@/server/signage/queries";
import { recordHeartbeat } from "@/server/signage/uptime";
import { recordDeviceEvents, recordHardware, trackNetwork } from "@/server/signage/anti-theft";
import { pendingLogRequestId } from "@/server/signage/player-log";
import { updateManifestVersion } from "@/server/signage/update-manifest";
import { recordBootContact, requestLogAfterPowerLoss } from "@/server/signage/boot-contact";

const NEXT_HEARTBEAT_SECONDS = 60;
/** Beyond this the device clock can no longer be trusted to stamp play logs (FM-30). */
const CLOCK_DRIFT_WARNING_SEC = 60;

/**
 * POST /api/player/heartbeat
 *
 * Liveness plus self-reported health. Android is sandboxed and cannot expose
 * SNMP or a node_exporter-style agent, so the player reports its own vitals
 * here instead. Only the latest sample is kept — uptime history is derivable
 * from PlayLog coverage, so no health-history table is needed.
 */
export async function POST(req: Request) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { device } = auth;

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    // A heartbeat with no body still proves liveness, which is its main job.
    body = {};
  }

  const parsed = heartbeatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body.", issues: parsed.error.issues.map((i) => i.message) },
      { status: 422 },
    );
  }
  const h = parsed.data;

  const now = new Date();
  const clockOffsetSec = h.sentAt ? Math.round((now.getTime() - new Date(h.sentAt).getTime()) / 1000) : null;

  const ip = clientIpFrom(req);
  const updated = await prisma.device.update({
    where: { id: device.id },
    data: {
      lastSeenAt: now,
      lastSeenIp: ip,
      playerAppVersion: h.appVersion ?? undefined,
      lastPlaylistVersion: h.playlistVersion ?? undefined,
      lastClockOffsetSec: clockOffsetSec,
      lastFreeStorageBytes: h.freeStorageBytes !== undefined ? BigInt(Math.trunc(h.freeStorageBytes)) : undefined,
      lastFreeMemoryBytes: h.freeMemoryBytes !== undefined ? BigInt(Math.trunc(h.freeMemoryBytes)) : undefined,
      lastUptimeSec: h.uptimeSec ?? undefined,
      lastScreenOn: h.screenOn ?? undefined,
      lastNetworkType: h.networkType ?? undefined,
      lastPlaybackError: h.lastPlaybackError ?? null,
      // A cleared error ends the stretch; a new one starts it (set below, only when not running yet).
      ...(h.lastPlaybackError ? {} : { playbackErrorSince: null }),
      audioPercent: h.audioPercent ?? undefined,
      brightnessPercent: h.brightnessPercent ?? undefined,
      lastConnectivityRebootAt: h.connectivityRebootAt ? new Date(h.connectivityRebootAt) : undefined,
    },
  });

  if (h.lastPlaybackError) {
    await prisma.device.updateMany({ where: { id: device.id, playbackErrorSince: null }, data: { playbackErrorSince: now } });
  }

  // Uptime history (Lejátszók): this 5-minute block had a heartbeat.
  await recordHeartbeat(device.id, now);
  // Anti-theft: IP history + stolen-screen alert, asset register, tamper log.
  await trackNetwork(device.id, ip, h.networkType ?? null, now);
  if (h.hardware) await recordHardware(device.id, h.hardware, now);
  const acceptedEventIds = h.events ? await recordDeviceEvents(device.id, h.events) : undefined;
  // Outage verdicts: how soon after boot it reached us; after a long power loss, keep its log.
  await recordBootContact(device.id, h.uptimeSec ?? undefined, now);
  await requestLogAfterPowerLoss(updated, h.events, now);

  // The player confirms a volume command by echoing its requestId; only the
  // currently pending one is cleared, so a stale echo never cancels a newer command.
  let pendingVolume = updated;
  if (h.appliedVolumeRequestId && updated.volumeRequestId === h.appliedVolumeRequestId) {
    pendingVolume = await prisma.device.update({
      where: { id: device.id },
      data: { volumeRequestId: null, volumeRequestPercent: null, volumeRequestedAt: null },
    });
  }

  // Same confirmation rule for brightness.
  if (h.appliedBrightnessRequestId && pendingVolume.brightnessRequestId === h.appliedBrightnessRequestId) {
    pendingVolume = await prisma.device.update({
      where: { id: device.id },
      data: { brightnessRequestId: null, brightnessRequestPercent: null, brightnessRequestedAt: null },
    });
  }

  // A remote reboot is confirmed by the first heartbeat after the unit is back.
  if (h.appliedRebootRequestId && pendingVolume.rebootRequestId === h.appliedRebootRequestId) {
    pendingVolume = await prisma.device.update({
      where: { id: device.id },
      data: { rebootRequestId: null, rebootRequestedAt: null, lastRemoteRebootAt: now },
    });
  }

  // Returned so a device running stale content can react within one heartbeat
  // rather than waiting out its full playlist poll interval (FM-59).
  const loop = {
    slotCount: device.slotCount,
    slotDurationSec: device.slotDurationSec,
    programmaticSlotIndex: device.programmaticSlotIndex,
  };
  // Same version as GET /playlist, upcoming loops included.
  const { playlistVersion } = await resolveDevicePlaylist(device, loop, now);

  // Commands ride the heartbeat the device already sends, so an operator
  // request needs no push channel and no extra polling. The same command is
  // repeated on every heartbeat until the upload clears it (or it expires), so
  // the player must treat requestId as the dedupe key.
  const commands: (
    | { type: "screenshot"; requestId: string; width: number; height: number }
    | { type: "setVolume"; requestId: string; percent: number }
    | { type: "setBrightness"; requestId: string; percent: number }
    | { type: "reboot"; requestId: string }
    | { type: "uploadLog"; requestId: string }
  )[] = [];
  const screenshotRequestId = pendingScreenshotRequestId(updated, now);
  if (screenshotRequestId) {
    commands.push({
      type: "screenshot",
      requestId: screenshotRequestId,
      width: SCREENSHOT_WIDTH_PX,
      height: SCREENSHOT_HEIGHT_PX,
    });
  }
  const volume = pendingVolumeCommand(pendingVolume, now);
  if (volume) commands.push({ type: "setVolume", ...volume });
  const brightness = pendingBrightnessCommand(pendingVolume, now);
  if (brightness) commands.push({ type: "setBrightness", ...brightness });
  const reboot = pendingRebootCommand(pendingVolume, now);
  if (reboot) commands.push({ type: "reboot", ...reboot });
  const logRequestId = pendingLogRequestId(updated, now);
  if (logRequestId) commands.push({ type: "uploadLog", requestId: logRequestId });

  // Changes whenever the self-update manifest changes: the player fetches it now (player-api.md §4).
  const manifestVersion = await updateManifestVersion();

  return NextResponse.json({
    serverTime: now.toISOString(),
    clockOffsetSec,
    clockDriftWarning: clockOffsetSec !== null && Math.abs(clockOffsetSec) > CLOCK_DRIFT_WARNING_SEC,
    nextHeartbeatSeconds: NEXT_HEARTBEAT_SECONDS,
    playlistVersion,
    commands,
    ...(acceptedEventIds ? { acceptedEventIds } : {}),
    ...(manifestVersion ? { updateManifestVersion: manifestVersion } : {}),
  });
}
