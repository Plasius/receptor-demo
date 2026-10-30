"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarSearch } from "lucide-react";
import { createBookingAction, getScreenAvailabilityAction } from "@/server/booking/actions";
import type { ScreenAvailability } from "@/server/booking/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hu } from "@/lib/hu";
import { toDateOnlyString } from "@/lib/dates";
import { BookingForm, BOOKING_DIALOG_CLASS, NetworkPicker, type BookingFormContext } from "./booking-form";
import { ScreenPicker } from "./screen-picker";

/**
 * "Can these screens take a campaign in this period?" — the same full-screen
 * layout as Új kampány (period left, colour-coded screens right), but it saves
 * nothing. "Kampány létrehozása ezekkel" carries the period and screens over
 * into the new-campaign form when the answer is yes.
 */
export function AvailabilityCheckButton({ ctx, canBook }: { ctx: BookingFormContext; canBook: boolean }) {
  const today = toDateOnlyString(new Date());
  const [open, setOpen] = useState(false);
  const [networkId, setNetworkId] = useState(ctx.networkId);
  const [mode, setMode] = useState<"check" | "create">("check");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [screens, setScreens] = useState<string[]>([]);
  const [availability, setAvailability] = useState<ScreenAvailability[] | null>(null);
  const [loading, startLoading] = useTransition();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open || !startDate || !endDate) return;
    startLoading(async () => {
      const result = await getScreenAvailabilityAction(networkId, startDate, endDate);
      setAvailability(result.ok ? result.screens : []);
    });
  }, [open, networkId, startDate, endDate]);

  const chosen = (availability ?? []).filter((a) => screens.includes(a.locationId));
  const full = chosen.filter((a) => a.freeSlots.length === 0);

  function handleCreate(formData: FormData) {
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

  return (
    <>
      <Button
        readOnlySafe
        variant="outline"
        onClick={() => {
          setMode("check");
          setOpen(true);
        }}
      >
        <CalendarSearch className="size-4" />
        Szabad helyek ellenőrzése
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={BOOKING_DIALOG_CLASS}>
          <DialogHeader>
            <DialogTitle>{mode === "check" ? "Szabad helyek ellenőrzése" : "Új kampány"}</DialogTitle>
          </DialogHeader>
          {mode === "create" ? (
            <BookingForm
              ctx={{ ...ctx, networkId }}
              initial={{ locationIds: screens, startDate, endDate }}
              onSubmit={handleCreate}
              pending={pending}
            />
          ) : (
            <div className="grid gap-6 lg:grid-cols-[minmax(22rem,28rem)_1fr]">
              <div className="space-y-4">
                <NetworkPicker
                  networks={ctx.networks}
                  value={networkId}
                  onChange={(id) => {
                    setNetworkId(id);
                    setScreens([]);
                  }}
                />
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="checkStart">{hu.common.from}</Label>
                    <Input
                      id="checkStart"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="checkEnd">{hu.common.to}</Label>
                    <Input id="checkEnd" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  Csak ellenőrzés — semmi nem mentődik. A képernyők színe a teljes időszakra mutatja, van-e szabad slot.
                </p>
                <div className="rounded-md border p-3 text-sm">
                  {screens.length === 0 ? (
                    <span className="text-muted-foreground">Jelöljön ki képernyőket a jobb oldalon.</span>
                  ) : full.length === 0 ? (
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">
                      Mind a {screens.length} kiválasztott képernyőn van szabad hely.
                    </span>
                  ) : (
                    <span className="font-medium text-destructive">
                      {full.length} / {screens.length} kiválasztott képernyő tele van ebben az időszakban.
                    </span>
                  )}
                </div>
                {canBook && (
                  <Button
                    disabled={screens.length === 0 || full.length > 0 || loading}
                    onClick={() => setMode("create")}
                  >
                    Kampány létrehozása ezekkel
                  </Button>
                )}
              </div>
              <div className="space-y-2 lg:border-l lg:pl-6">
                <Label>Képernyők</Label>
                <ScreenPicker availability={availability} loading={loading} selected={screens} onChange={setScreens} />
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
