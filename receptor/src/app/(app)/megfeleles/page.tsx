import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { listAuditLog, getDataQualityReport, getAdvertisingTaxRegister } from "@/server/compliance/queries";
import { AuditLogSection } from "./audit-log-section";
import { DataQualitySection } from "./data-quality-section";
import { AdTaxSection } from "./ad-tax-section";

export default async function MegfelelesPage() {
  await requirePermission("manageSettings");

  const now = new Date();
  const years = [now.getUTCFullYear() - 1, now.getUTCFullYear()];

  const [auditLog, dataQuality, adTax] = await Promise.all([
    listAuditLog(),
    getDataQualityReport(),
    getAdvertisingTaxRegister(years),
  ]);

  return (
    <div>
      <PageHeader
        title={hu.nav.megfeleles}
        description="Audit napló, heti adatminőségi jelentés és reklámadó-nyilvántartás — a hatósági határidők a Határidők oldalon jelennek meg."
      />
      <Tabs defaultValue="audit">
        <TabsList>
          <TabsTrigger value="audit">Audit napló</TabsTrigger>
          <TabsTrigger value="dataQuality">Adatminőség</TabsTrigger>
          <TabsTrigger value="adTax">Reklámadó</TabsTrigger>
        </TabsList>
        <TabsContent value="audit" className="pt-4">
          <AuditLogSection rows={auditLog} />
        </TabsContent>
        <TabsContent value="dataQuality" className="pt-4">
          <DataQualitySection exceptions={dataQuality} />
        </TabsContent>
        <TabsContent value="adTax" className="pt-4">
          <AdTaxSection rows={adTax} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
