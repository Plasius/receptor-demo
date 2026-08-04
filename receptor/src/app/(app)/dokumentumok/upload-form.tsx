"use client";

import { useRef, useTransition } from "react";
import { toast } from "sonner";
import { Upload } from "lucide-react";
import { uploadDocumentAction } from "@/server/extraction/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { hu } from "@/lib/hu";

const PURPOSE_ITEMS = {
  sales_contract: "Kimenő szerződés / megrendelés (értékesítés)",
  cost_invoice: "Bejövő költségszámla",
};

export function UploadForm() {
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await uploadDocumentAction(formData);
      if (result.ok) {
        toast.success("Dokumentum feltöltve, feldolgozás alatt.");
        formRef.current?.reset();
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <form ref={formRef} action={handleSubmit} className="flex flex-wrap items-center gap-3">
          <Select name="purpose" items={PURPOSE_ITEMS} defaultValue="sales_contract">
            <SelectTrigger className="w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="sales_contract">{PURPOSE_ITEMS.sales_contract}</SelectItem>
              <SelectItem value="cost_invoice">{PURPOSE_ITEMS.cost_invoice}</SelectItem>
            </SelectContent>
          </Select>
          <Input
            name="file"
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            required
            className="max-w-sm"
          />
          <Button type="submit" disabled={pending}>
            <Upload className="size-4" />
            {pending ? hu.common.loading : "Feltöltés és kinyerés indítása"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
