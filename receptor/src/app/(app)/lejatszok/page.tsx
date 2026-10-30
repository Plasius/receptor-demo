import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { loadDeviceRows } from "./device-rows";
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

  const [{ devices, devicesRaw }, locations, deviceTypesRaw, costInvoiceDocuments] = await Promise.all([
    loadDeviceRows(now),
    prisma.location.findMany({ include: { network: true }, orderBy: { name: "asc" } }),
    prisma.deviceType.findMany({ orderBy: { name: "asc" } }),
    prisma.document.findMany({
      where: { purpose: "cost_invoice", status: "approved" },
      orderBy: { createdAt: "desc" },
      select: { id: true, filename: true },
    }),
  ]);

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
