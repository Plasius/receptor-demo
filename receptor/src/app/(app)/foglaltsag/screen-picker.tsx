"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { ScreenAvailability } from "@/server/booking/queries";

type Tone = "free" | "low" | "full" | "suspended";

/** Colour per availability state — shared by the tiles and the legend. */
const TONE: Record<Tone, { tile: string; selected: string; dot: string; label: string }> = {
  free: {
    tile: "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40",
    selected: "bg-emerald-100 ring-emerald-600 dark:bg-emerald-900/60",
    dot: "bg-emerald-500",
    label: "Szabad",
  },
  low: {
    tile: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40",
    selected: "bg-amber-100 ring-amber-600 dark:bg-amber-900/60",
    dot: "bg-amber-500",
    label: "1 slot maradt",
  },
  full: {
    tile: "border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/40",
    selected: "bg-red-100 ring-red-600 dark:bg-red-900/60",
    dot: "bg-red-500",
    label: "Tele",
  },
  suspended: {
    tile: "border-dashed border-muted-foreground/40 bg-muted/50",
    selected: "bg-muted ring-muted-foreground",
    dot: "bg-muted-foreground/50",
    label: "Felfüggesztve",
  },
};

function toneOf(s: ScreenAvailability): Tone {
  if (s.freeSlots.length === 0) return "full";
  if (s.status === "suspended") return "suspended";
  return s.freeSlots.length === 1 ? "low" : "free";
}

/**
 * Which screens a booking runs on, as a colour-coded tile grid so the whole
 * network is visible at once. Availability is for the form's current date
 * range: a screen is bookable only if at least one slot is free on it for the
 * whole period (the server assigns the slot). Selected values ride along as
 * one hidden "locationIds" input per screen.
 */
export function ScreenPicker({
  availability,
  loading,
  selected,
  onChange,
}: {
  availability: ScreenAvailability[] | null;
  loading: boolean;
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const screens = availability ?? [];
  const free = screens.filter((s) => s.freeSlots.length > 0);
  // "Csak szabadok" picks screens that will actually play: free and not suspended.
  const bookable = free.filter((s) => s.status !== "suspended");
  const selectedSet = new Set(selected);
  const fullSelected = screens.filter((s) => selectedSet.has(s.locationId) && s.freeSlots.length === 0);

  function toggle(id: string, on: boolean) {
    onChange(on ? [...selected, id] : selected.filter((x) => x !== id));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(screens.map((s) => s.locationId))}>
          Összes
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(bookable.map((s) => s.locationId))}>
          Csak szabadok
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>
          Egyik sem
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {(Object.keys(TONE) as Tone[]).map((t) => (
            <span key={t} className="flex items-center gap-1">
              <span className={cn("size-2.5 rounded-full", TONE[t].dot)} />
              {TONE[t].label}
            </span>
          ))}
          <span className="font-medium text-foreground">
            {loading ? "Foglaltság frissítése…" : `${selected.length} kiválasztva · ${free.length}/${screens.length} szabad`}
          </span>
        </div>
      </div>

      {screens.length === 0 && !loading && (
        <p className="text-xs text-muted-foreground">Adja meg az időszakot a foglaltság megjelenítéséhez.</p>
      )}

      <div
        className={cn(
          "grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2 transition-opacity",
          loading && "opacity-60",
        )}
      >
        {screens.map((s) => {
          const tone = TONE[toneOf(s)];
          const isSelected = selectedSet.has(s.locationId);
          return (
            <label
              key={s.locationId}
              title={s.address ?? s.name}
              className={cn(
                "flex cursor-pointer flex-col gap-0.5 rounded-md border px-2 py-1.5 transition-colors",
                tone.tile,
                isSelected && cn("ring-2", tone.selected),
              )}
            >
              <span className="flex items-center gap-2">
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) => toggle(s.locationId, checked === true)}
                />
                <span className="truncate font-mono text-xs font-semibold">{s.code ?? "—"}</span>
                <span className={cn("ml-auto size-2.5 shrink-0 rounded-full", tone.dot)} />
              </span>
              <span className="flex items-baseline gap-2 text-xs">
                <span className="truncate text-muted-foreground">{s.name}</span>
                <span className="ml-auto shrink-0 font-medium">
                  {s.freeSlots.length === 0 ? "Tele" : `${s.freeSlots.length} szabad`}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      {fullSelected.length > 0 && (
        <p className="text-xs text-destructive">
          Nincs szabad slot a teljes időszakra: {fullSelected.map((s) => s.code ?? s.name).join(", ")} — vegye ki
          őket, vagy módosítsa az időszakot.
        </p>
      )}

      {selected.map((id) => (
        <input key={id} type="hidden" name="locationIds" value={id} />
      ))}
    </div>
  );
}
