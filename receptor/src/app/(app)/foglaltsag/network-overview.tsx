import { cn } from "@/lib/utils";

type OverviewDayData = { date: string; booked: number[] };

const WEEKDAYS_HU = ["H", "K", "Sze", "Cs", "P", "Szo", "V"];

function weekdayIndexMonday0(dateStr: string): number {
  return (new Date(`${dateStr}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * Whole-network month: per day, per slot, how many of the network's screens
 * have that slot booked. Read-only — pick a screen above to see (and edit)
 * exactly what it plays.
 */
export function NetworkOverview({
  days,
  screenCount,
  programmaticSlotIndex,
}: {
  days: OverviewDayData[];
  screenCount: number;
  programmaticSlotIndex: number | null;
}) {
  const leadingBlanks = days.length > 0 ? weekdayIndexMonday0(days[0].date) : 0;

  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">
        Slotonként a lefoglalt képernyők száma ({screenCount} képernyőből). Egy képernyő kiválasztásával látható,
        mit játszik pontosan.
      </p>
      <div className="mb-2 grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
        {WEEKDAYS_HU.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {days.map((day) => (
          <div key={day.date} className="min-h-28 rounded-md border p-1.5">
            <div className="mb-1 text-xs font-medium text-muted-foreground">{Number(day.date.slice(8, 10))}</div>
            <div className="space-y-0.5">
              {day.booked.map((n, slotIndex) => {
                const fill = screenCount > 0 ? n / screenCount : 0;
                return (
                  <div
                    key={slotIndex}
                    title={`${slotIndex + 1}. slot — ${n}/${screenCount} képernyő foglalt`}
                    className={cn(
                      "flex justify-between rounded-sm px-1 py-0.5 text-[10px] leading-tight",
                      slotIndex === programmaticSlotIndex
                        ? "bg-muted text-muted-foreground/60"
                        : fill >= 1
                          ? "bg-primary/30 text-foreground"
                          : fill > 0
                            ? "bg-primary/10 text-foreground"
                            : "bg-muted text-muted-foreground/60",
                    )}
                  >
                    <span>{slotIndex + 1}.</span>
                    <span>{slotIndex === programmaticSlotIndex ? "prog." : `${n}/${screenCount}`}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
