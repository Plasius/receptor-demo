"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createBookingAction, updateBookingAction, cancelBookingAction } from "@/server/booking/actions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BookingForm, BOOKING_DIALOG_CLASS, type BookingFormContext, type BookingFormValues } from "./booking-form";
import type { CalendarSlotEntry } from "@/server/booking/queries";

type DayData = {
  date: string; // YYYY-MM-DD
  slots: (CalendarSlotEntry | null)[];
};

const WEEKDAYS_HU = ["H", "K", "Sze", "Cs", "P", "Szo", "V"];

function weekdayIndexMonday0(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const jsDay = d.getUTCDay(); // 0=Sunday
  return (jsDay + 6) % 7; // 0=Monday
}

/**
 * One screen's month: every slot of every day, i.e. exactly what that player
 * plays. Creating from an empty cell preselects this screen; the slot itself
 * is still assigned by the server.
 */
export function SlotCalendar({
  ctx,
  locationId,
  slotCount,
  days,
  canEdit,
}: {
  ctx: BookingFormContext;
  locationId: string;
  slotCount: number;
  days: DayData[];
  canEdit: boolean;
}) {
  const [dialogState, setDialogState] = useState<
    | { mode: "create"; date: string; slotIndex: number }
    | { mode: "edit"; bookingId: string; date: string; slotIndex: number; entry: CalendarSlotEntry }
    | null
  >(null);
  const [pending, startTransition] = useTransition();

  const leadingBlanks = days.length > 0 ? weekdayIndexMonday0(days[0].date) : 0;

  function handleSlotClick(date: string, slotIndex: number, entry: CalendarSlotEntry | null) {
    if (!canEdit) return;
    if (entry) {
      setDialogState({ mode: "edit", bookingId: entry.campaignId, date, slotIndex, entry });
    } else {
      setDialogState({ mode: "create", date, slotIndex });
    }
  }

  function handleCreateSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await createBookingAction(formData);
      if (result.ok) {
        toast.success("Kampány létrehozva.");
        setDialogState(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleEditSubmit(bookingId: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateBookingAction(bookingId, formData);
      if (result.ok) {
        toast.success("Kampány frissítve.");
        if (result.warning) toast.warning(result.warning);
        setDialogState(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleCancel(bookingId: string) {
    startTransition(async () => {
      const result = await cancelBookingAction(bookingId);
      if (result.ok) {
        toast.success("Kampány lemondva.");
        if (result.warning) toast.warning(result.warning);
        setDialogState(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <div>
      <div className="mb-2 grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
        {WEEKDAYS_HU.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {days.map((day) => {
          const dayNum = Number(day.date.slice(8, 10));
          const emptyCount = day.slots.filter((s) => s === null).length;
          return (
            <div
              key={day.date}
              className={cn(
                "min-h-28 rounded-md border p-1.5",
                emptyCount === slotCount ? "bg-muted/40" : "bg-background",
              )}
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">{dayNum}</span>
                {emptyCount > 0 && (
                  <span className="text-[10px] text-muted-foreground">{emptyCount} szabad</span>
                )}
              </div>
              <div className="space-y-0.5">
                {day.slots.map((entry, slotIndex) => (
                  <button
                    key={slotIndex}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => handleSlotClick(day.date, slotIndex, entry)}
                    title={entry ? `${entry.clientName} — ${entry.mediaName}` : `${slotIndex + 1}. slot — szabad`}
                    className={cn(
                      "block w-full truncate rounded-sm px-1 py-0.5 text-left text-[10px] leading-tight",
                      entry
                        ? entry.status === "tentative"
                          ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                          : "bg-primary/15 text-foreground"
                        : "bg-muted text-muted-foreground/60 hover:bg-muted/80",
                      canEdit && "cursor-pointer",
                      !canEdit && "cursor-default",
                    )}
                  >
                    {entry ? entry.mediaName : "—"}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={dialogState !== null} onOpenChange={(open) => !open && setDialogState(null)}>
        <DialogContent className={BOOKING_DIALOG_CLASS}>
          {dialogState?.mode === "create" && (
            <>
              <DialogHeader>
                <DialogTitle>
                  Új kampány — {dialogState.date}
                </DialogTitle>
              </DialogHeader>
              <BookingForm
                ctx={ctx}
                initial={{ locationIds: [locationId], startDate: dialogState.date, endDate: dialogState.date }}
                onSubmit={handleCreateSubmit}
                pending={pending}
              />
            </>
          )}
          {dialogState?.mode === "edit" && (
            <>
              <DialogHeader>
                <DialogTitle>Kampány szerkesztése</DialogTitle>
              </DialogHeader>
              <BookingForm
                ctx={ctx}
                initial={{
                  id: dialogState.bookingId,
                  locationIds: dialogState.entry.locationIds,
                  startDate: dialogState.entry.startDate,
                  endDate: dialogState.entry.endDate,
                  clientId: dialogState.entry.clientId,
                  mediaName: dialogState.entry.mediaName,
                  mediaAssetId: dialogState.entry.mediaAssetId ?? "",
                  mediaSequence: dialogState.entry.mediaSequence,
                  mediaRotationLoops: dialogState.entry.mediaRotationLoops,
                  priceMinor: dialogState.entry.priceMinor,
                  agencyFeeMinor: dialogState.entry.agencyFeeMinor,
                  notes: dialogState.entry.notes ?? "",
                  status: dialogState.entry.status as BookingFormValues["status"],
                }}
                onSubmit={(fd) => handleEditSubmit(dialogState.bookingId, fd)}
                pending={pending}
              />
              <Button
                variant="destructive"
                size="sm"
                disabled={pending}
                onClick={() => handleCancel(dialogState.bookingId)}
              >
                Kampány lemondása
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
