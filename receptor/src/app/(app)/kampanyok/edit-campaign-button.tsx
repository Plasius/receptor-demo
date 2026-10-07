"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateBookingAction } from "@/server/booking/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  BookingForm,
  BOOKING_DIALOG_CLASS,
  type BookingFormContext,
  type BookingFormValues,
} from "../foglaltsag/booking-form";

/** Opens the same full-screen campaign form as Foglaltság, prefilled, for editing. */
export function EditCampaignButton({ ctx, initial }: { ctx: BookingFormContext; initial: BookingFormValues }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await updateBookingAction(initial.id!, formData);
      if (result.ok) {
        toast.success("Kampány frissítve.");
        if (result.warning) toast.warning(result.warning);
        setOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Szerkesztés
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={BOOKING_DIALOG_CLASS}>
          <DialogHeader>
            <DialogTitle>Kampány szerkesztése</DialogTitle>
          </DialogHeader>
          {open && <BookingForm ctx={ctx} initial={initial} onSubmit={handleSubmit} pending={pending} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
