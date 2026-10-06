import Link from "next/link";
import { cn } from "@/lib/utils";

const WEEKDAYS_HU = ["V", "H", "K", "Sze", "Cs", "P", "Szo"];

type ScreenRow = { locationId: string; label: string; name: string; address: string | null; days: number[] };

/** Cell colour by fill: free → green, filling → amber, full → red. */
function tone(share: number): string {
  if (share >= 1) return "bg-red-500/80 text-white";
  if (share >= 0.6) return "bg-amber-400/80 text-black";
  if (share > 0) return "bg-emerald-300/70 text-black dark:bg-emerald-700/60 dark:text-white";
  return "bg-muted/40 text-muted-foreground";
}

/**
 * Whole network for a month on one screen (made for desktop): a row per
 * screen, a column per day, each cell the share of that screen's sellable
 * slots booked that day. Any cell or screen code opens that player's own
 * Foglaltság calendar.
 */
export function NetworkOverview({
  dates,
  screens,
  hrefFor,
}: {
  dates: string[]; // YYYY-MM-DD
  screens: ScreenRow[];
  hrefFor: Record<string, string>;
}) {
  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">
        Képernyőnként és naponként a foglalt eladható slotok aránya. Kattintson egy cellára vagy kódra a lejátszó saját
        naptárához.
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-56 min-w-56 bg-background px-2 py-1 text-left font-medium">Cím</th>
              <th className="sticky left-56 z-10 border-r bg-background px-2 py-1 text-left font-medium">Képernyő</th>
              {dates.map((d) => {
                const date = new Date(`${d}T00:00:00Z`);
                const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
                return (
                  <th
                    key={d}
                    className={cn(
                      "min-w-11 px-0.5 py-1 text-center font-medium",
                      weekend && "text-muted-foreground",
                      d === todayStr && "bg-primary/10",
                    )}
                  >
                    <div>{date.getUTCDate()}</div>
                    <div className="text-[10px] font-normal">{WEEKDAYS_HU[date.getUTCDay()]}</div>
                  </th>
                );
              })}
              <th className="px-2 py-1 text-right font-medium">Hó</th>
            </tr>
          </thead>
          <tbody>
            {screens.map((s) => {
              const avg = s.days.length > 0 ? s.days.reduce((a, b) => a + b, 0) / s.days.length : 0;
              return (
                <tr key={s.locationId} className="border-t">
                  <td
                    className="sticky left-0 z-10 w-56 max-w-56 min-w-56 truncate bg-background px-2 py-0.5 text-muted-foreground"
                    title={s.address ?? s.name}
                  >
                    {s.address ?? s.name}
                  </td>
                  <td className="sticky left-56 z-10 border-r bg-background px-2 py-0.5 whitespace-nowrap">
                    <Link
                      href={hrefFor[s.locationId]}
                      className="font-mono font-semibold hover:underline"
                      title={s.name}
                    >
                      {s.label}
                    </Link>
                  </td>
                  {s.days.map((share, i) => (
                    <td key={dates[i]} className="p-0.5">
                      <Link
                        href={hrefFor[s.locationId]}
                        title={`${s.label} · ${dates[i]} · ${Math.round(share * 100)}% foglalt`}
                        className={cn(
                          "block rounded-sm py-1 text-center tabular-nums hover:ring-2 hover:ring-primary",
                          tone(share),
                        )}
                      >
                        {Math.round(share * 100)}%
                      </Link>
                    </td>
                  ))}
                  <td className="px-2 py-0.5 text-right font-medium tabular-nums">{Math.round(avg * 100)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
