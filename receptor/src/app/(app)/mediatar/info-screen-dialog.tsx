"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Info } from "lucide-react";
import { createInfoScreenAction } from "@/server/signage/actions";
import { INFO_PANELS, INFO_PANEL_LABELS } from "@/server/info/config";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Creates an info screen creative: the player draws it from live data (date,
 * name day, weather, air quality, BKK departures near the screen), so it can
 * be booked into any slot like an ad — typically as a 0 Ft house booking.
 */
export function InfoScreenDialog() {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [panels, setPanels] = useState<string[]>(INFO_PANELS.filter((p) => p !== "qr"));

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await createInfoScreenAction(formData);
      if (result.ok) {
        toast.success("Infó képernyő létrehozva — a foglalásoknál kreatívként választható.");
        setOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Info className="size-4" />
        Új infó képernyő
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Új infó képernyő</DialogTitle>
          </DialogHeader>
          <form action={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="title">Cím a képernyőn</Label>
              <Input id="title" name="title" defaultValue="Budapest ma" maxLength={40} required />
            </div>

            <div className="space-y-2">
              <Label>Panelek</Label>
              {INFO_PANELS.map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={panels.includes(p)}
                    onCheckedChange={(on) => setPanels(on ? [...panels, p] : panels.filter((x) => x !== p))}
                  />
                  {INFO_PANEL_LABELS[p]}
                </label>
              ))}
              {panels.map((p) => (
                <input key={p} type="hidden" name="panels" value={p} />
              ))}
            </div>

            {panels.includes("qr") && (
              <div className="space-y-2">
                <Label htmlFor="qrLabel">Felirat a QR mellett (a kód a example.com-ra visz)</Label>
                <Input id="qrLabel" name="qrLabel" defaultValue="Hirdessen nálunk" maxLength={60} />
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              10 mp-es slotra készül. Az adatokat a Receptor központilag gyűjti és gyorsítótárazza; az időjárás- és
              BKK-panelhez API-kulcs kell a Beállításokban. BKK-ról csak a képernyő közelében lévő forgalmi zavar jelenik
              meg — ha nincs zavar, a panel sem. A QR-sáv „Hirdetés” felirattal, a közérdekű adatoktól elkülönítve
              jelenik meg.
            </p>

            <DialogFooter>
              <Button type="submit" disabled={pending || panels.length === 0}>
                Létrehozás
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
