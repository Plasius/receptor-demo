import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { computeMonthlyAmortizationMinor, computeCapexTotalMinor } from "@/server/finance/capex";
import { monthRange } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { listPlayers } from "@/server/signage/queries";
import { PlayersSection } from "./players-section";
import { DevicesSection } from "./devices-section";
import { DeviceTypesSection } from "./device-types-section";

export default async function LejatszokPage() {
  const user = await requireUser();
  const canEdit = can(user.role, "manageMasterData");

  const now = new Date();
  const { start: currentMonthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const [players, locations, deviceTypesRaw, devices, costInvoiceDocuments] = await Promise.all([
    listPlayers(),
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

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.lejatszok}
        description="A képernyők futásidejű állapota (online/offline, futó lista, regisztráció), törzsadata és beruházása egy helyen."
      />
      <Tabs defaultValue="lejatszok">
        <TabsList>
          <TabsTrigger value="lejatszok">{hu.nav.lejatszok}</TabsTrigger>
          <TabsTrigger value="eszkozok">{hu.nav.eszkozok}</TabsTrigger>
          <TabsTrigger value="eszkoztipusok">{hu.nav.eszkoztipusok}</TabsTrigger>
        </TabsList>

        <TabsContent value="lejatszok" className="pt-4">
          <PlayersSection
            players={players.map((p) => ({
              ...p,
              lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null,
              registrationTokenExpiresAt: p.registrationTokenExpiresAt
                ? p.registrationTokenExpiresAt.toISOString()
                : null,
            }))}
            canEdit={canEdit}
            canSimulate={process.env.NODE_ENV !== "production"}
          />
        </TabsContent>

        <TabsContent value="eszkozok" className="pt-4">
          <DevicesSection
            devices={devices.map((d) => ({
              id: d.id,
              assetId: d.assetId,
              locationId: d.locationId,
              locationName: d.location.name,
              networkName: d.location.network.name,
              deviceTypeId: d.deviceTypeId,
              deviceTypeName: d.deviceType.name,
              resolutionWidth: d.resolutionWidth,
              resolutionHeight: d.resolutionHeight,
              active: d.active,
              serialNumber: d.serialNumber,
              model: d.model,
              installDate: d.installDate ? d.installDate.toISOString().slice(0, 10) : null,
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
            }))}
            locations={locations.map((l) => ({ id: l.id, name: l.name, networkName: l.network.name }))}
            deviceTypes={deviceTypesRaw.map((d) => ({ id: d.id, name: d.name }))}
            documents={costInvoiceDocuments.map((doc) => ({ id: doc.id, name: doc.filename }))}
          />
        </TabsContent>

        <TabsContent value="eszkoztipusok" className="pt-4">
          <DeviceTypesSection deviceTypes={deviceTypesRaw} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
