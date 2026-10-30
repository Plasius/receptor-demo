"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { createBookingAction } from "@/server/booking/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toDateOnlyString } from "@/lib/dates";
import { BookingForm, BOOKING_DIALOG_CLASS, NetworkPicker, type BookingFormContext } from "./booking-form";

export function NewBookingButton({
  ctx,
  defaultLocationIds = [],
  defaultOpen = false,
  label = "Új kampány",
}: {
  ctx: BookingFormContext;
  defaultLocationIds?: string[];
  defaultOpen?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [networkId, setNetworkId] = useState(ctx.networkId);
  const [pending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await createBookingAction(formData);
      if (result.ok) {
        toast.success("Kampány létrehozva.");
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
            <DialogTitle>Új kampány</DialogTitle>
          </DialogHeader>
          <NetworkPicker networks={ctx.networks} value={networkId} onChange={setNetworkId} />
          <BookingForm
            key={networkId}
            ctx={{ ...ctx, networkId }}
            initial={{ locationIds: defaultLocationIds, startDate: today, endDate: today }}
            onSubmit={handleSubmit}
            pending={pending}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
