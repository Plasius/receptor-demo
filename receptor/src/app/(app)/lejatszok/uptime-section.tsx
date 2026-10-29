import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { UptimeHistory } from "@/server/signage/uptime";

type Row = { deviceId: string; assetId: string; locationName: string; networkName: string };

const hourLabel = new Intl.DateTimeFormat("hu-HU", {
  timeZone: "Europe/Budapest",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const dayLabel = new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", month: "short", day: "numeric", weekday: "short" });

function cellColor(v: number | null): string {
  if (v === null) return "bg-muted";
  if (v >= 0.99) return "bg-emerald-500";
  if (v >= 0.75) return "bg-amber-400";
  if (v > 0) return "bg-orange-500";
  return "bg-red-600";
}

/** One sample value per colour band of cellColor, with what it means. */
const LEGEND: [number | null, string][] = [
  [1, "Végig üzemelt (99–100%)"],
  [0.9, "Rövid kiesés (75–99%)"],
  [0.5, "Hosszabb kiesés (1–75%)"],
  [0, "Egész órában nem jelentkezett"],
  [null, "Még nincs adat"],
];

const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(v >= 0.999 ? 0 : 1)}%`);

/**
 * Last 7 days of every screen, one column per hour: green = heartbeats all
 * hour, amber/orange = gaps, red = none, grey = before history began.
 * Worst screens first, so problems are at the top.
 */
export function UptimeSection({ rows, history }: { rows: Row[]; history: UptimeHistory }) {
  const byId = new Map(history.devices.map((d) => [d.deviceId, d]));
  const sorted = [...rows].sort((a, b) => (byId.get(a.deviceId)?.uptime ?? 2) - (byId.get(b.deviceId)?.uptime ?? 2));
  const tracked = history.devices.filter((d) => d.uptime !== null);
  const overall = tracked.length > 0 ? tracked.reduce((s, d) => s + (d.uptime ?? 0), 0) / tracked.length : null;
  const hourMs = 3_600_000;
  const startedRecently = history.trackedFrom.getTime() > history.windowStart.getTime();

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Üzemidő — elmúlt 7 nap{" "}
          <span className="ml-1 text-sm font-normal text-muted-foreground">
            hálózatszinten <span className="font-medium text-foreground">{pct(overall)}</span>
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          A szívverések alapján: egy 5 perces szakasz akkor „üzemel”, ha jött belőle legalább egy szívverés. Óránként
          egy oszlop.
          {startedRecently && ` Az előzmény ${hourLabel.format(history.trackedFrom)} óta gyűlik.`}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
          {LEGEND.map(([value, label]) => (
            <span key={label} className="flex items-center gap-1.5">
              <span className={`inline-block h-3 w-4 rounded-sm ${cellColor(value)}`} />
              {label}
            </span>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="ml-[13rem] flex text-[10px] text-muted-foreground">
          {Array.from({ length: 7 }, (_, d) => (
            <span key={d} className="flex-1 border-l pl-1">
              {dayLabel.format(new Date(history.windowStart.getTime() + d * 24 * hourMs))}
            </span>
          ))}
          <span className="w-14" />
        </div>
        {sorted.map((r) => {
          const d = byId.get(r.deviceId);
          return (
            <div key={r.deviceId} className="flex items-center gap-2">
              <div className="w-[12.5rem] shrink-0 truncate text-xs" title={`${r.locationName} · ${r.networkName}`}>
                <span className="font-mono font-medium">{r.assetId}</span>{" "}
                <span className="text-muted-foreground">{r.locationName}</span>
              </div>
              <div className="flex h-4 min-w-0 flex-1 overflow-hidden rounded-sm">
                {(d?.hours ?? []).map((v, h) => (
                  <span
                    key={h}
                    className={`h-full flex-1 ${cellColor(v)} ${h % 24 === 0 ? "border-l border-background" : ""}`}
                    title={`${hourLabel.format(new Date(history.windowStart.getTime() + h * hourMs))} — ${pct(v)}`}
                  />
                ))}
              </div>
              <span className="w-14 shrink-0 text-right text-xs tabular-nums">{pct(d?.uptime ?? null)}</span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
