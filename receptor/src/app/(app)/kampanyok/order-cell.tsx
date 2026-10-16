"use client";

import { useRef, useTransition } from "react";
import { toast } from "sonner";
import { FileDown, FileCheck2, Upload } from "lucide-react";
import { uploadSignedOrderAction } from "@/server/campaign/actions";
import { Button } from "@/components/ui/button";

/**
 * Order form (megrendelő) for one campaign. A direct client gets our PDF to
 * sign; an agency sends its own order, so there is nothing to generate. The
 * signed copy — ours or the agency's — is always uploaded here.
 */
export function OrderCell({
  campaignId,
  hasSigned,
  isAgency,
  canEdit,
}: {
  campaignId: string;
  hasSigned: boolean;
  isAgency: boolean;
  canEdit: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();

  function upload(file: File) {
    const formData = new FormData();
    formData.set("file", file);
    startTransition(async () => {
      const result = await uploadSignedOrderAction(campaignId, formData);
      if (result.ok) toast.success("Aláírt megrendelő elmentve.");
      else toast.error(result.error);
      if (inputRef.current) inputRef.current.value = "";
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {!isAgency && (
        <a
          href={`/api/campaigns/${campaignId}/order/pdf`}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
        >
          <FileDown className="size-3.5" />
          Megrendelő (PDF)
        </a>
      )}
      {hasSigned && (
        <a
          href={`/api/campaigns/${campaignId}/order/signed`}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
        >
          <FileCheck2 className="size-3.5" />
          {isAgency ? "Ügynökségi megrendelő" : "Aláírt megrendelő"}
        </a>
      )}
      {canEdit && (
        <>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload(file);
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1 text-xs"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="size-3.5" />
            {hasSigned
              ? "Csere"
              : isAgency
                ? "Megrendelő feltöltése"
                : "Aláírt feltöltése"}
          </Button>
        </>
      )}
    </div>
  );
}
