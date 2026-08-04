import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import type { CostInvoiceExtractionResult, ExtractionResult } from "@/server/extraction/types";
import { UploadForm } from "./upload-form";
import { DocumentsList } from "./documents-list";

export default async function DokumentumokPage() {
  const user = await requireUser();
  const canEdit = can(user.role, "manageDocuments");

  const [documents, clients, networks, categories] = await Promise.all([
    prisma.document.findMany({
      include: { extractionRuns: { orderBy: { createdAt: "desc" }, take: 1 }, campaign: true, financeEntry: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, taxId: true } }),
    prisma.network.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, slotCount: true } }),
    prisma.costCategory.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.dokumentumok}
        description="AI-alapú adatkinyerés: Kampányfelvétel (kimenő szerződés/megrendelés jóváhagyásával kampány + foglalás jön létre) VAGY bejövő költségszámla rögzítése — a feltöltéskor választható. Fájlt csak ideiglenesen tárolunk, nem ez a rendszer médiatára."
      />
      {canEdit && <UploadForm />}
      <DocumentsList
        documents={documents.map((d) => {
          const latestRun = d.extractionRuns[0];
          return {
            id: d.id,
            filename: d.filename,
            purpose: d.purpose,
            status: d.status,
            createdAt: d.createdAt.toISOString(),
            campaignId: d.campaign?.id ?? null,
            financeEntryId: d.financeEntry?.id ?? null,
            latestRun: latestRun
              ? {
                  id: latestRun.id,
                  status: latestRun.status,
                  errorMessage: latestRun.errorMessage,
                  confidence: latestRun.confidence,
                  result: latestRun.resultJson
                    ? d.purpose === "cost_invoice"
                      ? (JSON.parse(latestRun.resultJson) as CostInvoiceExtractionResult)
                      : (JSON.parse(latestRun.resultJson) as ExtractionResult)
                    : null,
                }
              : null,
          };
        })}
        clients={clients}
        networks={networks}
        categories={categories}
        canEdit={canEdit}
      />
    </div>
  );
}
