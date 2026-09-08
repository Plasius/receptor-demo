import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { computeMonthlyAmortizationMinor, computeCapexTotalMinor } from "@/server/finance/capex";
import { monthRange } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { DevicesSection } from "./devices-section";

export default async function EszkozokPage() {
  await requirePermission("manageMasterData");

  const [locations, deviceTypes, devices, costInvoiceDocuments] = await Promise.all([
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

  const now = new Date();
  const { start: currentMonthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  return (
    <div>
      <PageHeader title={hu.nav.eszkozok} description="Eszköz-törzsadat és beruházás (CAPEX)." />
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
        deviceTypes={deviceTypes.map((d) => ({ id: d.id, name: d.name }))}
        documents={costInvoiceDocuments.map((doc) => ({ id: doc.id, name: doc.filename }))}
      />
    </div>
  );
}
