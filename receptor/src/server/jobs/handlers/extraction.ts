import "server-only";
import { prisma } from "@/server/db/client";
import { readStoredFile } from "@/server/storage/adapter";
import { getExtractionProvider } from "@/server/extraction/provider";
import type { CostInvoiceExtractionResult, ExtractionResult } from "@/server/extraction/types";

function averageConfidence(result: ExtractionResult | CostInvoiceExtractionResult): number {
  const fields = Object.values(result) as { confidence: number }[];
  if (fields.length === 0) return 0;
  return fields.reduce((sum, f) => sum + f.confidence, 0) / fields.length;
}

export async function runExtraction(payload: Record<string, unknown>): Promise<void> {
  const documentId = payload.documentId as string;
  const document = await prisma.document.findUnique({ where: { id: documentId } });
  if (!document) throw new Error(`Nincs ilyen dokumentum: ${documentId}`);

  await prisma.document.update({ where: { id: documentId }, data: { status: "processing" } });

  const run = await prisma.extractionRun.create({
    data: { documentId, provider: getExtractionProvider().name, status: "running" },
  });

  try {
    const buffer = await readStoredFile(document.storagePath);
    const provider = getExtractionProvider();
    const { result, usage } =
      document.purpose === "cost_invoice"
        ? await provider.extractCostInvoice({ buffer, mimeType: document.mimeType })
        : await provider.extractSalesContract({ buffer, mimeType: document.mimeType });
    const confidence = averageConfidence(result);

    await prisma.extractionRun.update({
      where: { id: run.id },
      data: {
        status: "succeeded",
        resultJson: JSON.stringify(result),
        usageJson: JSON.stringify(usage),
        confidence,
        completedAt: new Date(),
      },
    });
    await prisma.document.update({ where: { id: documentId }, data: { status: "needs_review" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await prisma.extractionRun.update({
      where: { id: run.id },
      data: { status: "failed", errorMessage: message, completedAt: new Date() },
    });
    await prisma.document.update({ where: { id: documentId }, data: { status: "failed" } });
    throw e;
  }
}
