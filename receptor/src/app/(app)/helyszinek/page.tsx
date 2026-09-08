import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { getNetworkSummaries } from "@/server/masterdata/queries";
import { getActiveAgreement } from "@/server/contracts/queries";
import { PageHeader } from "@/components/page-header";
import { toDateOnlyString } from "@/lib/dates";
import { hu } from "@/lib/hu";
import { LocationsSection } from "./locations-section";

export default async function HelyszinekPage() {
  await requirePermission("manageMasterData");

  const [networkSummaries, locations, frameworkContracts] = await Promise.all([
    getNetworkSummaries(),
    prisma.location.findMany({ include: { network: true }, orderBy: { name: "asc" } }),
    prisma.frameworkContract.findMany({ include: { landlord: true }, orderBy: { startDate: "desc" } }),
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
      <LocationsSection
        locations={locationsWithAgreement}
        networks={networkSummaries.map((n) => ({ id: n.id, name: n.name }))}
        frameworkContracts={frameworkContracts.map((c) => ({
          id: c.id,
          label: `${c.landlord.name} (${toDateOnlyString(c.startDate)}${c.endDate ? ` – ${toDateOnlyString(c.endDate)}` : ""})`,
        }))}
      />
    </div>
  );
}
