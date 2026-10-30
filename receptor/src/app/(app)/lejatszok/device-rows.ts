import "server-only";
import { prisma } from "@/server/db/client";
import { computeMonthlyAmortizationMinor, computeCapexTotalMinor } from "@/server/finance/capex";
import { monthRange } from "@/lib/dates";
import { listPlayers, getDeviceBandwidthUsage } from "@/server/signage/queries";

/**
 * Every screen with its master data and live player state, serialised for the
 * client — shared by Lejátszók and the phone home screen (/telefon), so both
 * show the same status and drive the same remote controls.
 */
export async function loadDeviceRows(now = new Date()) {
  const { start: currentMonthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
  const [players, bandwidthUsage, devicesRaw] = await Promise.all([
    listPlayers(),
    getDeviceBandwidthUsage(),
    prisma.device.findMany({
      include: { location: { include: { network: true } }, deviceType: true, capex: true },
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
      resolutionHeight: d.resolutionHeight,
      active: d.active,
      warrantyUntil: d.warrantyUntil ? d.warrantyUntil.toISOString().slice(0, 10) : null,
      playerIdentifier: d.playerIdentifier,
      routerIdentifier: d.routerIdentifier,
      simIdentifier: d.simIdentifier,
      latitude: d.location.latitude,
      longitude: d.location.longitude,
      capex: d.capex.map((c) => ({
        id: c.id,
        purchaseMinor: c.purchaseMinor,
        installationMinor: c.installationMinor,
        cablingMinor: c.cablingMinor,
        ancillaryMinor: c.ancillaryMinor,
        totalMinor: computeCapexTotalMinor(c),
        usefulLifeMonths: c.usefulLifeMonths,
        purchaseDate: c.purchaseDate.toISOString().slice(0, 10),
        monthlyAmortizationMinor: computeMonthlyAmortizationMinor(c, currentMonthStart) ?? 0,
        supplierDocumentId: c.supplierDocumentId,
        notes: c.notes,
      })),
      status: runtime.status,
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
