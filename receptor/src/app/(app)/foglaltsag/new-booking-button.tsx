"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { createBookingAction } from "@/server/booking/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toDateOnlyString } from "@/lib/dates";
import { BookingForm } from "./booking-form";

export function NewBookingButton({
  networkId,
  slotCount,
  clients,
  mediaNames,
}: {
  networkId: string;
  slotCount: number;
  clients: { id: string; name: string }[];
  mediaNames: string[];
}) {
  const [open, setOpen] = useState(false);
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
        Új foglalás
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Új foglalás</DialogTitle>
          </DialogHeader>
          <BookingForm
            networkId={networkId}
            slotCount={slotCount}
            clients={clients}
            mediaNames={mediaNames}
            initial={{ slotIndex: 0, startDate: today, endDate: today }}
            onSubmit={handleSubmit}
            pending={pending}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
