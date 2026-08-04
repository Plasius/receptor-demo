"use client";

import { useRef, useTransition } from "react";
import { toast } from "sonner";
import { Upload } from "lucide-react";
import { uploadDocumentAction } from "@/server/extraction/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { hu } from "@/lib/hu";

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
