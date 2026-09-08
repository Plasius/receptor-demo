import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { getNetworkSummaries } from "@/server/masterdata/queries";
import { getActiveAgreement } from "@/server/contracts/queries";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toDateOnlyString } from "@/lib/dates";
import { hu } from "@/lib/hu";
import { LocationsSection } from "./locations-section";
import { LandlordsSection } from "./landlords-section";
import { NetworksSection } from "./networks-section";

export default async function HelyszinekPage() {
  await requirePermission("manageMasterData");

  const [networkSummaries, locations, frameworkContracts, landlordRows] = await Promise.all([
    getNetworkSummaries(),
    prisma.location.findMany({ include: { network: true }, orderBy: { name: "asc" } }),
    prisma.frameworkContract.findMany({ include: { landlord: true }, orderBy: { startDate: "desc" } }),
    prisma.landlord.findMany({
      orderBy: { name: "asc" },
      include: { frameworkContracts: { include: { locationAgreements: true }, orderBy: { startDate: "desc" } } },
    }),
  ]);

  const locationsWithAgreement = await Promise.all(
    locations.map(async (l) => {
      const agreement = await getActiveAgreement(l.id);
      return {
        id: l.id,
        name: l.name,
        city: l.city,
        address: l.address,
        note: l.note,
        depositPaidMinor: l.depositPaidMinor,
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
      <PageHeader title={hu.nav.helyszinek} description="Fizikai helyszínek, státusz és aktív helyszíni megállapodás." />
      <Tabs defaultValue="helyszinek" className="mt-4">
        <TabsList>
          <TabsTrigger value="helyszinek">{hu.nav.helyszinek}</TabsTrigger>
          <TabsTrigger value="berbeadok">{hu.nav.berbeadok}</TabsTrigger>
          <TabsTrigger value="halozatok">{hu.nav.halozatok}</TabsTrigger>
        </TabsList>

        <TabsContent value="helyszinek" className="pt-4">
          <LocationsSection
            locations={locationsWithAgreement}
            networks={networkSummaries.map((n) => ({ id: n.id, name: n.name }))}
            frameworkContracts={frameworkContracts.map((c) => ({
              id: c.id,
              label: `${c.landlord.name} (${toDateOnlyString(c.startDate)}${c.endDate ? ` – ${toDateOnlyString(c.endDate)}` : ""})`,
            }))}
          />
        </TabsContent>

        <TabsContent value="berbeadok" className="pt-4">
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
              locationCount: new Set(
                l.frameworkContracts.flatMap((c) => c.locationAgreements.map((a) => a.locationId)),
              ).size,
              contract: l.frameworkContracts[0]
                ? {
                    id: l.frameworkContracts[0].id,
                    startDate: toDateOnlyString(l.frameworkContracts[0].startDate),
                    endDate: l.frameworkContracts[0].endDate
                      ? toDateOnlyString(l.frameworkContracts[0].endDate)
                      : null,
                    extensionNoticeLeadDays: l.frameworkContracts[0].extensionNoticeLeadDays,
                    extensionCutoffDate: l.frameworkContracts[0].extensionCutoffDate
                      ? toDateOnlyString(l.frameworkContracts[0].extensionCutoffDate)
                      : null,
                    defaultRentMinor: l.frameworkContracts[0].defaultRentMinor,
                    defaultPaymentTermDays: l.frameworkContracts[0].defaultPaymentTermDays,
                    signedPdfPath: l.frameworkContracts[0].signedPdfPath,
                    notes: l.frameworkContracts[0].notes,
                  }
                : null,
            }))}
          />
        </TabsContent>

        <TabsContent value="halozatok" className="pt-4">
          <NetworksSection networks={networkSummaries} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
