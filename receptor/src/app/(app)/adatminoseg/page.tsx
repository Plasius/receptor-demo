import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { getDataQualityReport } from "@/server/compliance/queries";
import { DataQualitySection } from "./data-quality-section";

export default async function AdatminosegPage() {
  await requirePermission("manageSettings");

  const dataQuality = await getDataQualityReport();

  return (
    <div>
      <PageHeader title={hu.nav.adatminoseg} description="Élőben számolt nyitott kivételek — hiányos eszköz-törzsadat. A hiányzó mezőket a Lejátszók → Szerkesztés alatt lehet pótolni." />
      <div className="mt-4">
        <DataQualitySection exceptions={dataQuality} />
      </div>
    </div>
  );
}
