"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { createBookingAction } from "@/server/booking/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toDateOnlyString } from "@/lib/dates";
import { BookingForm, BOOKING_DIALOG_CLASS, type BookingFormContext } from "./booking-form";

export function NewBookingButton({
  ctx,
  defaultLocationIds = [],
  defaultCampaignId,
  defaultOpen = false,
  label = "Új foglalás",
}: {
  ctx: BookingFormContext;
  defaultLocationIds?: string[];
  defaultCampaignId?: string;
  defaultOpen?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [pending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await createBookingAction(formData);
      if (result.ok) {
        toast.success("Foglalás létrehozva.");
        setOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  const today = toDateOnlyString(new Date());

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={BOOKING_DIALOG_CLASS}>
          <DialogHeader>
            <DialogTitle>Új foglalás</DialogTitle>
          </DialogHeader>
          <BookingForm
            ctx={ctx}
            initial={{ locationIds: defaultLocationIds, campaignId: defaultCampaignId, startDate: today, endDate: today }}
            onSubmit={handleSubmit}
            pending={pending}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
