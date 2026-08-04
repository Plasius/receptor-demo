import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { getNetworkSummaries } from "@/server/masterdata/queries";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { NetworksSection } from "./networks-section";
import { LocationsSection } from "./locations-section";
import { DeviceTypesSection } from "./device-types-section";
import { ClientsSection } from "./clients-section";

export default async function TorzsadatokPage() {
  await requirePermission("manageMasterData");

  const [networkSummaries, locations, deviceTypes, clients] = await Promise.all([
    getNetworkSummaries(),
    prisma.location.findMany({
      include: { network: true, deviceCounts: { include: { deviceType: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.deviceType.findMany({ orderBy: { name: "asc" } }),
    prisma.client.findMany({ orderBy: { name: "asc" } }),
  ]);

  return (
    <div>
      <PageHeader title={hu.nav.torzsadatok} description="Hálózatok, helyszínek, eszköztípusok és ügyfelek." />
      <Tabs defaultValue="networks">
        <TabsList>
          <TabsTrigger value="networks">{hu.network.plural}</TabsTrigger>
          <TabsTrigger value="locations">{hu.location.plural}</TabsTrigger>
          <TabsTrigger value="deviceTypes">{hu.deviceType.plural}</TabsTrigger>
          <TabsTrigger value="clients">{hu.client.plural}</TabsTrigger>
        </TabsList>
        <TabsContent value="networks" className="pt-4">
          <NetworksSection networks={networkSummaries} />
        </TabsContent>
        <TabsContent value="locations" className="pt-4">
          <LocationsSection
            locations={locations.map((l) => ({
              id: l.id,
              name: l.name,
              city: l.city,
              address: l.address,
              note: l.note,
              active: l.active,
              networkId: l.networkId,
              networkName: l.network.name,
              deviceCounts: l.deviceCounts.map((dc) => ({
                deviceTypeId: dc.deviceTypeId,
                deviceTypeName: dc.deviceType.name,
                quantity: dc.quantity,
              })),
            }))}
            networks={networkSummaries.map((n) => ({ id: n.id, name: n.name }))}
            deviceTypes={deviceTypes.map((d) => ({ id: d.id, name: d.name }))}
          />
        </TabsContent>
        <TabsContent value="deviceTypes" className="pt-4">
          <DeviceTypesSection deviceTypes={deviceTypes} />
        </TabsContent>
        <TabsContent value="clients" className="pt-4">
          <ClientsSection clients={clients} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
