import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { computeMonthlyAmortizationMinor, computeCapexTotalMinor } from "@/server/finance/capex";
import { monthRange } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { listPlayers, getDeviceBandwidthUsage } from "@/server/signage/queries";
import { DevicesSection } from "./devices-section";
import { DeviceTypesSection } from "./device-types-section";
import { UptimeSection } from "./uptime-section";
import { getUptimeHistory } from "@/server/signage/uptime";
import { AntiTheftSection } from "./anti-theft-section";
import { EVENT_LABELS, getAntiTheftView } from "@/server/signage/anti-theft";
import { mailEnabled } from "@/server/mail/send";

export default async function LejatszokPage() {
  const user = await requireUser();
  const canEdit = can(user.role, "manageMasterData");

  const now = new Date();
  const { start: currentMonthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const [players, bandwidthUsage, locations, deviceTypesRaw, devicesRaw, costInvoiceDocuments] = await Promise.all([
    listPlayers(),
    getDeviceBandwidthUsage(),
    prisma.location.findMany({ include: { network: true }, orderBy: { name: "asc" } }),
    prisma.deviceType.findMany({ orderBy: { name: "asc" } }),
    prisma.device.findMany({
      include: { location: { include: { network: true } }, deviceType: true, capex: true },
      orderBy: { assetId: "asc" },
    }),
    prisma.document.findMany({
      where: { purpose: "cost_invoice", status: "approved" },
      orderBy: { createdAt: "desc" },
      select: { id: true, filename: true },
    }),
  ]);

  const playersById = new Map(players.map((p) => [p.id, p]));
  const [uptime, antiTheft] = await Promise.all([getUptimeHistory(devicesRaw.map((d) => d.id), now), getAntiTheftView()]);
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  const alertRow = (a: (typeof antiTheft.openAlerts)[number]) => ({
    id: a.id,
    deviceId: a.deviceId,
    assetId: a.device.assetId,
    locationName: a.device.location.name,
    kind: a.kind,
    openedAt: a.openedAt.toISOString(),
    silentSince: iso(a.silentSince),
    ip: a.ip,
    provider: a.provider,
    mailedAt: iso(a.mailedAt),
    closedAt: iso(a.closedAt),
    resolution: a.resolution,
  });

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
      bandwidthLast7DaysBytes: bandwidth.last7DaysBytes,
      bandwidthLast30DaysBytes: bandwidth.last30DaysBytes,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.lejatszok}
        description="A képernyők törzsadata, beruházása és futásidejű állapota (online/offline, futó lista, regisztráció) egy helyen."
      />
      <Tabs defaultValue="lejatszok">
        <TabsList>
          <TabsTrigger value="lejatszok">{hu.nav.lejatszok}</TabsTrigger>
          <TabsTrigger value="uzemido">Üzemidő</TabsTrigger>
          <TabsTrigger value="lopasvedelem">
            Lopásvédelem
            {antiTheft.openAlerts.length > 0 && (
              <span className="ml-1.5 rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-white">
                {antiTheft.openAlerts.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="eszkoztipusok">{hu.nav.eszkoztipusok}</TabsTrigger>
        </TabsList>

        <TabsContent value="lejatszok" className="pt-4">
          <DevicesSection
            devices={devices}
            locations={locations.map((l) => ({ id: l.id, name: l.name, networkName: l.network.name }))}
            deviceTypes={deviceTypesRaw.map((d) => ({ id: d.id, name: d.name }))}
            documents={costInvoiceDocuments.map((doc) => ({ id: doc.id, name: doc.filename }))}
            canEdit={canEdit}
            canSimulate={process.env.NODE_ENV !== "production"}
          />
        </TabsContent>

        <TabsContent value="uzemido" className="pt-4">
          <UptimeSection
            history={{
              windowStart: uptime.windowStart.toISOString(),
              dayStart: uptime.dayStart.toISOString(),
              trackedFrom: uptime.trackedFrom.toISOString(),
              devices: uptime.devices,
            }}
            rows={devicesRaw.map((d) => ({
              deviceId: d.id,
              assetId: d.assetId,
              locationName: d.location.name,
              networkName: d.location.network.name,
            }))}
          />
        </TabsContent>

        <TabsContent value="lopasvedelem" className="pt-4">
          <AntiTheftSection
            canEdit={canEdit}
            canSettings={can(user.role, "manageSettings")}
            view={{
              openAlerts: antiTheft.openAlerts.map(alertRow),
              recentAlerts: antiTheft.recentAlerts.map(alertRow),
              devices: antiTheft.devices.map((d) => ({
                id: d.id,
                assetId: d.assetId,
                locationName: d.location.name,
                hwSerial: d.hwSerial,
                hwWifiMac: d.hwWifiMac,
                hwEthMac: d.hwEthMac,
                hwModel: d.hwModel,
                hwReportedAt: iso(d.hwReportedAt),
                theftReportedAt: iso(d.theftReportedAt),
                providers: d.networksSeen.map((n) => n.provider),
                ipSessions: d.ipSessions.map((s) => ({
                  ip: s.ip,
                  provider: s.provider,
                  networkType: s.networkType,
                  firstAt: s.firstAt.toISOString(),
                  lastAt: s.lastAt.toISOString(),
                })),
              })),
              events: antiTheft.events.map((e) => ({
                id: e.id,
                assetId: e.device.assetId,
                type: e.type,
                label: EVENT_LABELS[e.type] ?? e.type,
                at: e.at.toISOString(),
                detail: e.detail,
              })),
              settings: {
                offlineMinutes: antiTheft.settings.offlineMinutes,
                quietFrom: antiTheft.settings.quietFrom ?? "",
                quietTo: antiTheft.settings.quietTo ?? "",
                recipients: antiTheft.settings.recipients.join(", "),
              },
              mailEnabled: mailEnabled(),
            }}
          />
        </TabsContent>

        <TabsContent value="eszkoztipusok" className="pt-4">
          <DeviceTypesSection deviceTypes={deviceTypesRaw} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
