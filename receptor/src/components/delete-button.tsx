"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { hu } from "@/lib/hu";

type ActionResult = { ok: true } | { ok: false; error: string };

/**
 * Confirm-then-delete control shared by every list in the app.
 *
 * Deletion is irreversible and these buttons sit in dense table rows, so it
 * always costs a second, deliberate click. The server action stays the real
 * authority — it is what refuses a record something still references — and this
 * only surfaces whatever it says.
 */
export function DeleteButton({
  onDelete,
  title,
  description,
  label = hu.common.delete,
  disabled = false,
}: {
  onDelete: () => Promise<ActionResult>;
  /** What is being deleted, shown in the confirmation, e.g. "Demobox hálózat". */
  title: string;
  /** Optional extra warning about what else goes with it. */
  description?: string;
  label?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleConfirm() {
    startTransition(async () => {
      const result = await onDelete();
      if (result.ok) {
        toast.success(`${title} törölve.`);
        setOpen(false);
      } else {
        // Kept open: the refusal names what still references the record, and
        // closing the dialog would hide it behind the row the operator just
        // tried to delete.
        toast.error(result.error);
      }
    });
  }

  return (
    <>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Törlés megerősítése</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            Biztosan törli: <span className="font-medium">{title}</span>?
          </p>
          <p className="text-sm text-muted-foreground">
            {description ?? "A művelet nem vonható vissza."}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {hu.common.cancel}
            </Button>
            <Button variant="destructive" onClick={handleConfirm} disabled={pending}>
              {pending ? hu.common.loading : hu.common.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
