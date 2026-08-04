import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import type { ExtractionResult } from "@/server/extraction/types";
import { UploadForm } from "./upload-form";
import { DocumentsList } from "./documents-list";

export default async function DokumentumokPage() {
  const user = await requireUser();
  const canEdit = can(user.role, "manageDocuments");

  const [documents, clients, networks] = await Promise.all([
    prisma.document.findMany({
      include: { extractionRuns: { orderBy: { createdAt: "desc" }, take: 1 }, contract: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, taxId: true } }),
    prisma.network.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, slotCount: true } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={hu.nav.dokumentumok} description="Szerződések / megrendelések automatikus adatkinyerése." />
      {canEdit && <UploadForm />}
      <DocumentsList
        documents={documents.map((d) => {
          const latestRun = d.extractionRuns[0];
          return {
            id: d.id,
            filename: d.filename,
            status: d.status,
            createdAt: d.createdAt.toISOString(),
            contractId: d.contract?.id ?? null,
            latestRun: latestRun
              ? {
                  id: latestRun.id,
                  status: latestRun.status,
                  errorMessage: latestRun.errorMessage,
                  confidence: latestRun.confidence,
                  result: latestRun.resultJson ? (JSON.parse(latestRun.resultJson) as ExtractionResult) : null,
                }
              : null,
          };
        })}
        clients={clients}
        networks={networks}
        canEdit={canEdit}
      />
    </div>
  );
}
