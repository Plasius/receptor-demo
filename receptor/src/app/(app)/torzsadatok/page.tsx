import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { getNetworkSummaries } from "@/server/masterdata/queries";
import { getActiveAgreement } from "@/server/contracts/queries";
import { computeMonthlyAmortizationMinor, computeCapexTotalMinor } from "@/server/finance/capex";
import { monthRange } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { toDateOnlyString } from "@/lib/dates";
import { NetworksSection } from "./networks-section";
import { LocationsSection } from "./locations-section";
import { LandlordsSection } from "./landlords-section";
import { DeviceTypesSection } from "./device-types-section";
import { DevicesSection } from "./devices-section";
import { ClientsSection } from "./clients-section";

export default async function TorzsadatokPage() {
  await requirePermission("manageMasterData");

  const [networkSummaries, locations, deviceTypes, devices, clients, landlordRows, frameworkContracts, costInvoiceDocuments] =
    await Promise.all([
      getNetworkSummaries(),
      prisma.location.findMany({
        include: { network: true },
        orderBy: { name: "asc" },
      }),
      prisma.deviceType.findMany({ orderBy: { name: "asc" } }),
      prisma.device.findMany({
        include: { location: { include: { network: true } }, deviceType: true, capex: true },
        orderBy: { assetId: "asc" },
      }),
      prisma.client.findMany({ orderBy: { name: "asc" } }),
      prisma.landlord.findMany({
        orderBy: { name: "asc" },
        include: { frameworkContracts: { include: { locationAgreements: true }, orderBy: { startDate: "desc" } } },
      }),
      prisma.frameworkContract.findMany({ include: { landlord: true }, orderBy: { startDate: "desc" } }),
      prisma.document.findMany({
        where: { purpose: "cost_invoice", status: "approved" },
        orderBy: { createdAt: "desc" },
        select: { id: true, filename: true },
      }),
    ]);

  const now = new Date();
  const { start: currentMonthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const locationsWithAgreement = await Promise.all(
    locations.map(async (l) => {
      const agreement = await getActiveAgreement(l.id);
      return {
        id: l.id,
        name: l.name,
        city: l.city,
        address: l.address,
        note: l.note,
        status: l.status,
        alternativeSiteClaimStatus: l.alternativeSiteClaimStatus,
        networkId: l.networkId,
        networkName: l.network.name,
        agreement: agreement
          ? {
              id: agreement.id,
              frameworkContractId: agreement.frameworkContractId,
              landlordName: agreement.frameworkContract.landlord.name,
              rentMinor: agreement.rentMinor,
              paymentMethod: agreement.paymentMethod,
              dueDayOfMonth: agreement.dueDayOfMonth,
              placementDetails: agreement.placementDetails,
              handoverConditions: agreement.handoverConditions,
              landlordMaintenanceDuties: agreement.landlordMaintenanceDuties,
              signedPdfPath: agreement.signedPdfPath,
              validFrom: toDateOnlyString(agreement.validFrom),
              validTo: agreement.validTo ? toDateOnlyString(agreement.validTo) : null,
            }
          : null,
      };
    }),
  );

  return (
    <div>
      <PageHeader
        title={hu.nav.torzsadatok}
        description="Hálózatok, helyszínek, bérbeadók/szerződések, eszköztípusok, eszközök és ügyfelek."
      />
      <Tabs defaultValue="networks">
        <TabsList>
          <TabsTrigger value="networks">{hu.network.plural}</TabsTrigger>
          <TabsTrigger value="locations">{hu.location.plural}</TabsTrigger>
          <TabsTrigger value="landlords">Bérbeadók</TabsTrigger>
          <TabsTrigger value="deviceTypes">{hu.deviceType.plural}</TabsTrigger>
          <TabsTrigger value="devices">Eszközök</TabsTrigger>
          <TabsTrigger value="clients">{hu.client.plural}</TabsTrigger>
        </TabsList>
        <TabsContent value="networks" className="pt-4">
          <NetworksSection networks={networkSummaries} />
        </TabsContent>
        <TabsContent value="locations" className="pt-4">
          <LocationsSection
            locations={locationsWithAgreement}
            networks={networkSummaries.map((n) => ({ id: n.id, name: n.name }))}
            frameworkContracts={frameworkContracts.map((c) => ({
              id: c.id,
              label: `${c.landlord.name} (${toDateOnlyString(c.startDate)}${c.endDate ? ` – ${toDateOnlyString(c.endDate)}` : ""})`,
            }))}
          />
        </TabsContent>
        <TabsContent value="landlords" className="pt-4">
          <LandlordsSection
            landlords={landlordRows.map((l) => ({
              id: l.id,
              name: l.name,
              taxId: l.taxId,
              address: l.address,
              contactName: l.contactName,
              contactEmail: l.contactEmail,
              contactPhone: l.contactPhone,
              notes: l.notes,
              locationCount: new Set(l.frameworkContracts.flatMap((c) => c.locationAgreements.map((a) => a.locationId)))
                .size,
              contracts: l.frameworkContracts.map((c) => ({
                id: c.id,
                startDate: toDateOnlyString(c.startDate),
                endDate: c.endDate ? toDateOnlyString(c.endDate) : null,
                extensionNoticeLeadDays: c.extensionNoticeLeadDays,
                extensionCutoffDate: c.extensionCutoffDate ? toDateOnlyString(c.extensionCutoffDate) : null,
                defaultRentMinor: c.defaultRentMinor,
                defaultPaymentTermDays: c.defaultPaymentTermDays,
                signedPdfPath: c.signedPdfPath,
                notes: c.notes,
              })),
            }))}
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
              serialNumber: d.serialNumber,
              model: d.model,
              installDate: d.installDate ? d.installDate.toISOString().slice(0, 10) : null,
              warrantyUntil: d.warrantyUntil ? d.warrantyUntil.toISOString().slice(0, 10) : null,
              playerIdentifier: d.playerIdentifier,
              routerIdentifier: d.routerIdentifier,
              simIdentifier: d.simIdentifier,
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
            deviceTypes={deviceTypes.map((d) => ({ id: d.id, name: d.name }))}
            documents={costInvoiceDocuments.map((doc) => ({ id: doc.id, name: doc.filename }))}
          />
        </TabsContent>
        <TabsContent value="clients" className="pt-4">
          <ClientsSection clients={clients} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
