import "server-only";
import { prisma } from "@/server/db/client";
import { pendingLogRequestId } from "@/server/signage/player-log";
import { listPlayers, getDeviceBandwidthUsage } from "@/server/signage/queries";

/**
 * Every screen with its master data and live player state, serialised for the
 * client — shared by Lejátszók and the phone home screen (/telefon), so both
 * show the same status and drive the same remote controls.
 */
export async function loadDeviceRows() {
  const [players, bandwidthUsage, devicesRaw] = await Promise.all([
    listPlayers(),
    getDeviceBandwidthUsage(),
    // Same set as listPlayers: a stolen screen is shown only on Lopásvédelem.
    prisma.device.findMany({
      where: { theftReportedAt: null },
      include: { location: { include: { network: true } }, deviceType: true },
      orderBy: { assetId: "asc" },
    }),
  ]);
  const playersById = new Map(players.map((p) => [p.id, p]));

  const devices = devicesRaw.map((d) => {
    const runtime = playersById.get(d.id)!;
    const bandwidth = bandwidthUsage.get(d.id) ?? { last7DaysBytes: 0, last30DaysBytes: 0 };
    return {
      id: d.id,
      assetId: d.assetId,
      locationId: d.locationId,
      locationName: d.location.name,
      networkId: d.location.networkId,
      networkName: d.location.network.name,
      deviceTypeId: d.deviceTypeId,
      deviceTypeName: d.deviceType.name,
      resolutionWidth: d.resolutionWidth,
      listNumber: d.listNumber,
      resolutionHeight: d.resolutionHeight,
      active: d.active,
      warrantyUntil: d.warrantyUntil ? d.warrantyUntil.toISOString().slice(0, 10) : null,
      playerIdentifier: d.playerIdentifier,
      routerIdentifier: d.routerIdentifier,
      simIdentifier: d.simIdentifier,
      latitude: d.location.latitude,
      longitude: d.location.longitude,
      status: runtime.status,
      logRequested: pendingLogRequestId(d) !== null,
      lastLogAt: d.lastLogAt ? d.lastLogAt.toISOString() : null,
      lastSeenAt: runtime.lastSeenAt ? runtime.lastSeenAt.toISOString() : null,
      lastSeenIp: runtime.lastSeenIp,
      playerAppVersion: runtime.playerAppVersion,
      clockOffsetSec: runtime.clockOffsetSec,
      clockDriftWarning: runtime.clockDriftWarning,
      playlistUpToDate: runtime.playlistUpToDate,
      freeStorageBytes: runtime.freeStorageBytes,
      uptimeSec: runtime.uptimeSec,
      networkType: runtime.networkType,
      lastPlaybackError: runtime.lastPlaybackError,
      playbackErrorPersistent: runtime.playbackErrorPersistent,
      hasPendingRegistrationToken: runtime.hasPendingRegistrationToken,
      registrationTokenExpiresAt: runtime.registrationTokenExpiresAt
        ? runtime.registrationTokenExpiresAt.toISOString()
        : null,
      audioPercent: runtime.audioPercent,
      pendingVolumePercent: runtime.pendingVolumePercent,
      brightnessPercent: runtime.brightnessPercent,
      pendingBrightnessPercent: runtime.pendingBrightnessPercent,
      rebootPendingSince: runtime.rebootPendingSince?.toISOString() ?? null,
      rebootExpiredAt: runtime.rebootExpiredAt?.toISOString() ?? null,
      lastRemoteRebootAt: runtime.lastRemoteRebootAt?.toISOString() ?? null,
      lastConnectivityRebootAt: runtime.lastConnectivityRebootAt?.toISOString() ?? null,
      bandwidthLast7DaysBytes: bandwidth.last7DaysBytes,
      bandwidthLast30DaysBytes: bandwidth.last30DaysBytes,
    };
  });

  return { devices, devicesRaw };
}

export type DeviceRow = Awaited<ReturnType<typeof loadDeviceRows>>["devices"][number];
