"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { retryExtractionAction,
  deleteDocumentAction,
} from "@/server/extraction/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";
import { hu } from "@/lib/hu";
import type { CostInvoiceExtractionResult, ExtractionResult } from "@/server/extraction/types";
import { ReviewDialog } from "./review-dialog";
import { CostInvoiceReviewDialog } from "./cost-invoice-review-dialog";

type DocumentRow = {
  id: string;
  filename: string;
  purpose: string;
  status: string;
  createdAt: string;
  campaignId: string | null;
  financeEntryId: string | null;
  latestRun: {
    id: string;
    status: string;
    errorMessage: string | null;
    confidence: number | null;
    result: ExtractionResult | CostInvoiceExtractionResult | null;
  } | null;
};

type Option = { id: string; name: string };

const STATUS_LABEL: Record<string, string> = {
  queued: hu.document.queued,
  processing: hu.document.processing,
  needs_review: hu.document.needsReview,
  approved: hu.document.approved,
  failed: hu.document.failed,
};

const STATUS_VARIANT: Record<string, "default" | "outline" | "secondary" | "destructive"> = {
  queued: "outline",
  processing: "secondary",
  needs_review: "default",
  approved: "secondary",
  failed: "destructive",
};

const PURPOSE_LABEL: Record<string, string> = {
  sales_contract: "Kimenő szerződés",
  cost_invoice: "Költségszámla",
};

export function DocumentsList({
  documents,
  clients,
  networks,
  categories,
  canEdit,
}: {
  documents: DocumentRow[];
  clients: (Option & { taxId: string | null })[];
  networks: (Option & { slotCount: number })[];
  categories: Option[];
  canEdit: boolean;
}) {
  const [reviewTarget, setReviewTarget] = useState<DocumentRow | null>(null);
  const [pending, startTransition] = useTransition();

  function handleRetry(id: string) {
    startTransition(async () => {
      const result = await retryExtractionAction(id);
      if (result.ok) toast.success("Újrafeldolgozás elindítva.");
      else toast.error(result.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{hu.document.plural}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fájlnév</TableHead>
              <TableHead>Cél</TableHead>
              <TableHead>Feltöltve</TableHead>
              <TableHead>{hu.common.status}</TableHead>
              <TableHead>Megbízhatóság</TableHead>
              {canEdit && <TableHead className="text-right">{hu.common.actions}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {documents.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  {hu.common.noData}
                </TableCell>
              </TableRow>
            )}
            {documents.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="font-medium">{d.filename}</TableCell>
                <TableCell>
                  <Badge variant="outline">{PURPOSE_LABEL[d.purpose] ?? d.purpose}</Badge>
                </TableCell>
                <TableCell>{formatDateTime(d.createdAt)}</TableCell>
                <TableCell>
                  <Badge variant={STATUS_VARIANT[d.status] ?? "outline"}>
                    {STATUS_LABEL[d.status] ?? d.status}
                  </Badge>
                  {d.status === "failed" && d.latestRun?.errorMessage && (
                    <p className="mt-1 max-w-64 text-xs text-destructive">{d.latestRun.errorMessage}</p>
                  )}
                </TableCell>
                <TableCell>
                  {d.latestRun?.confidence !== null && d.latestRun?.confidence !== undefined
                    ? `${Math.round(d.latestRun.confidence * 100)}%`
                    : "—"}
                </TableCell>
                {canEdit && (
                  <TableCell className="text-right space-x-2">
                    {d.status === "needs_review" && d.latestRun?.result && (
                      <Button size="sm" onClick={() => setReviewTarget(d)}>
                        Jóváhagyás
                      </Button>
                    )}
                    {d.status === "failed" && (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => handleRetry(d.id)}>
                        Újrapróbálás
                      </Button>
                    )}
                    <DeleteButton
                      title={d.filename}
                      description="Csak akkor törölhető, ha nem lett belőle kampány, költségtétel vagy beruházás."
                      onDelete={() => deleteDocumentAction(d.id)}
                    />
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      {reviewTarget?.latestRun?.result &&
        (reviewTarget.purpose === "cost_invoice" ? (
          <CostInvoiceReviewDialog
            document={reviewTarget}
            result={reviewTarget.latestRun.result as CostInvoiceExtractionResult}
            categories={categories}
            networks={networks}
            onClose={() => setReviewTarget(null)}
          />
        ) : (
          <ReviewDialog
            document={reviewTarget}
            result={reviewTarget.latestRun.result as ExtractionResult}
            clients={clients}
            networks={networks}
            onClose={() => setReviewTarget(null)}
          />
        ))}
    </Card>
  );
}
