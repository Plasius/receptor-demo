"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { checkCreativeAction } from "@/server/creative-check/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function CreativeCheckDialog({
  bookingId,
  mediaName,
  onClose,
}: {
  bookingId: string;
  mediaName: string;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ passed: boolean; issues: string[] } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function handleSubmit(formData: FormData) {
    setResult(null);
    startTransition(async () => {
      const res = await checkCreativeAction(formData);
      if (res.ok) {
        setResult({ passed: res.passed, issues: res.issues });
        if (res.passed) toast.success("Kreatív-ellenőrzés sikeres.");
        else toast.error("Kreatív-ellenőrzés sikertelen — lásd a részleteket.");
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Kreatív-ellenőrzés — {mediaName}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          A videófájlt csak az ellenőrzéshez, ideiglenesen dolgozzuk fel — nem tároljuk. Formátum, hossz és
          felbontás kerül összevetésre a hálózat aktív eszközeinek specifikációjával.
        </p>
        <form ref={formRef} action={handleSubmit} className="space-y-4">
          <input type="hidden" name="bookingId" value={bookingId} />
          <div className="space-y-2">
            <Label htmlFor="file">Videófájl</Label>
            <Input id="file" name="file" type="file" accept="video/mp4,video/quicktime,video/x-msvideo,video/webm" required />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "Ellenőrzés…" : "Ellenőrzés indítása"}
            </Button>
          </DialogFooter>
        </form>
        {result && (
          <div className="space-y-2 rounded-md border p-3">
            <Badge variant={result.passed ? "secondary" : "destructive"}>
              {result.passed ? "Megfelelt" : "Nem felelt meg"}
            </Badge>
            {result.issues.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {result.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
