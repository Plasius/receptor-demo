import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { toDateOnlyString } from "@/lib/dates";
import { hu } from "@/lib/hu";
import { LandlordsSection } from "./landlords-section";

export default async function BerbeadokPage() {
  await requirePermission("manageMasterData");

  const landlordRows = await prisma.landlord.findMany({
    orderBy: { name: "asc" },
    include: { frameworkContracts: { include: { locationAgreements: true }, orderBy: { startDate: "desc" } } },
  });

  return (
    <div>
      <PageHeader title={hu.nav.berbeadok} description="Bérbeadók és a hozzájuk tartozó keretszerződések." />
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
    </div>
  );
}
