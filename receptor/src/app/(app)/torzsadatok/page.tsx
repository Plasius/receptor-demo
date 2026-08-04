import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { getNetworkSummaries } from "@/server/masterdata/queries";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { NetworksSection } from "./networks-section";
import { LocationsSection } from "./locations-section";
import { DeviceTypesSection } from "./device-types-section";
import { DevicesSection } from "./devices-section";
import { ClientsSection } from "./clients-section";

export default async function TorzsadatokPage() {
  await requirePermission("manageMasterData");

  const [networkSummaries, locations, deviceTypes, devices, clients] = await Promise.all([
    getNetworkSummaries(),
    prisma.location.findMany({
      include: { network: true },
      orderBy: { name: "asc" },
    }),
    prisma.deviceType.findMany({ orderBy: { name: "asc" } }),
    prisma.device.findMany({
      include: { location: { include: { network: true } }, deviceType: true },
      orderBy: { assetId: "asc" },
    }),
    prisma.client.findMany({ orderBy: { name: "asc" } }),
  ]);

  return (
    <div>
      <PageHeader title={hu.nav.torzsadatok} description="Hálózatok, helyszínek, eszköztípusok, eszközök és ügyfelek." />
      <Tabs defaultValue="networks">
        <TabsList>
          <TabsTrigger value="networks">{hu.network.plural}</TabsTrigger>
          <TabsTrigger value="locations">{hu.location.plural}</TabsTrigger>
          <TabsTrigger value="deviceTypes">{hu.deviceType.plural}</TabsTrigger>
          <TabsTrigger value="devices">Eszközök</TabsTrigger>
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
            }))}
            networks={networkSummaries.map((n) => ({ id: n.id, name: n.name }))}
          />
        </TabsContent>
        <TabsContent value="deviceTypes" className="pt-4">
          <DeviceTypesSection deviceTypes={deviceTypes} />
        </TabsContent>
        <TabsContent value="devices" className="pt-4">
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
            }))}
            locations={locations.map((l) => ({ id: l.id, name: l.name, networkName: l.network.name }))}
            deviceTypes={deviceTypes.map((d) => ({ id: d.id, name: d.name }))}
          />
        </TabsContent>
        <TabsContent value="clients" className="pt-4">
          <ClientsSection clients={clients} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
