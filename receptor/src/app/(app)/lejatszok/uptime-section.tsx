"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { DeviceUptime } from "@/server/signage/uptime";

type Row = { deviceId: string; assetId: string; locationName: string; networkName: string };

/** UptimeHistory with dates as ISO strings (it crosses into this client component). */
export type UptimeView = {
  windowStart: string;
  dayStart: string;
  trackedFrom: string;
  devices: DeviceUptime[];
};

const HOUR_MS = 3_600_000;
const BLOCK_MS = 5 * 60_000;

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", ...opts });
const hourLabel = fmt({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const timeLabel = fmt({ hour: "2-digit", minute: "2-digit" });
const hourOnly = fmt({ hour: "2-digit" });
const dayLabel = fmt({ month: "short", day: "numeric", weekday: "short" });

function cellColor(v: number | null): string {
  if (v === null) return "bg-muted";
  if (v >= 0.99) return "bg-emerald-500";
  if (v >= 0.75) return "bg-amber-400";
  if (v > 0) return "bg-orange-500";
  return "bg-red-600";
}

/** One sample value per colour band, with what it means in each view. */
const LEGEND_7D: [number | null, string][] = [
  [1, "Végig üzemelt (99–100%)"],
  [0.9, "Rövid kiesés (75–99%)"],
  [0.5, "Hosszabb kiesés (1–75%)"],
  [0, "Egész órában nem jelentkezett"],
  [null, "Még nincs adat"],
];
const LEGEND_24H: [number | null, string][] = [
  [1, "Jött szívverés (5 perc)"],
  [0, "Nem jött szívverés (5 perc)"],
  [null, "Még nincs adat / folyamatban"],
];

const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(v >= 0.999 ? 0 : 1)}%`);

/** Share of the tracked 5-minute blocks with a heartbeat. */
function blockShare(blocks: (boolean | null)[]): number | null {
  const tracked = blocks.filter((b) => b !== null);
  return tracked.length === 0 ? null : tracked.filter(Boolean).length / tracked.length;
}

/**
 * Uptime per screen from heartbeats. Two views:
 * - Last 24 hours (default): one column per hour, each split into its twelve
 *   5-minute blocks, with Budapest hour labels — when exactly a screen dropped.
 * - Last 7 days: one cell per hour, coloured by the share of blocks with a beat.
 * Worst screens first, so problems are at the top.
 */
export function UptimeSection({ rows, history }: { rows: Row[]; history: UptimeView }) {
  const [view, setView] = useState<"24h" | "7d">("24h");
  const byId = new Map(history.devices.map((d) => [d.deviceId, d]));
  const score = (d?: DeviceUptime) => (d ? (view === "24h" ? blockShare(d.blocks) : d.uptime) : null);
  const sorted = [...rows].sort((a, b) => (score(byId.get(a.deviceId)) ?? 2) - (score(byId.get(b.deviceId)) ?? 2));
  const scores = history.devices.map((d) => score(d)).filter((v): v is number => v !== null);
  const overall = scores.length > 0 ? scores.reduce((s, v) => s + v, 0) / scores.length : null;
  const windowStart = new Date(history.windowStart).getTime();
  const dayStart = new Date(history.dayStart).getTime();
  const trackedFrom = new Date(history.trackedFrom);
  const startedRecently = trackedFrom.getTime() > windowStart;
  const legend = view === "24h" ? LEGEND_24H : LEGEND_7D;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>
            Üzemidő — {view === "24h" ? "utolsó 24 óra" : "elmúlt 7 nap"}{" "}
            <span className="ml-1 text-sm font-normal text-muted-foreground">
              hálózatszinten <span className="font-medium text-foreground">{pct(overall)}</span>
            </span>
          </CardTitle>
          <div className="flex rounded-md border p-0.5">
            <Button readOnlySafe size="sm" variant={view === "24h" ? "secondary" : "ghost"} onClick={() => setView("24h")}>
              Utolsó 24 óra
            </Button>
            <Button readOnlySafe size="sm" variant={view === "7d" ? "secondary" : "ghost"} onClick={() => setView("7d")}>
              7 nap
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          A szívverések alapján: egy 5 perces szakasz akkor „üzemel”, ha jött belőle legalább egy szívverés.{" "}
          {view === "24h" ? "Óránként egy oszlop, benne 12 darab 5 perces sáv." : "Óránként egy oszlop."}
          {startedRecently && ` Az előzmény ${hourLabel.format(trackedFrom)} óta gyűlik.`} Az egér alatt a pontos idő.
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
          {legend.map(([value, label]) => (
            <span key={label} className="flex items-center gap-1.5">
              <span className={`inline-block h-3 w-4 rounded-sm ${cellColor(value)}`} />
              {label}
            </span>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {/* Time axis */}
        <div className="flex items-end gap-2">
          <div className="w-[12.5rem] shrink-0" />
          <div className="flex min-w-0 flex-1 text-[10px] text-muted-foreground">
            {view === "24h"
              ? Array.from({ length: 24 }, (_, h) => (
                  <span key={h} className="flex-1 border-l pl-0.5">
                    {h % 2 === 0 ? hourOnly.format(new Date(dayStart + h * HOUR_MS)) : ""}
                  </span>
                ))
              : Array.from({ length: 7 }, (_, d) => (
                  <span key={d} className="flex-1 border-l pl-1">
                    {dayLabel.format(new Date(windowStart + d * 24 * HOUR_MS))}
                  </span>
                ))}
          </div>
          <span className="w-14 shrink-0" />
        </div>

        {sorted.map((r) => {
          const d = byId.get(r.deviceId);
          return (
            <div key={r.deviceId} className="flex items-center gap-2">
              <div className="w-[12.5rem] shrink-0 truncate text-xs" title={`${r.locationName} · ${r.networkName}`}>
                <span className="font-mono font-medium">{r.assetId}</span>{" "}
                <span className="text-muted-foreground">{r.locationName}</span>
              </div>
              {view === "24h" ? (
                <div className="flex h-5 min-w-0 flex-1 gap-px">
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h} className="flex h-full flex-1 overflow-hidden rounded-[2px]">
                      {(d?.blocks ?? []).slice(h * 12, h * 12 + 12).map((b, i) => {
                        const t = new Date(dayStart + (h * 12 + i) * BLOCK_MS);
                        return (
                          <span
                            key={i}
                            className={`h-full flex-1 ${cellColor(b === null ? null : b ? 1 : 0)}`}
                            title={`${timeLabel.format(t)}–${timeLabel.format(new Date(t.getTime() + BLOCK_MS))} — ${
                              b === null ? "nincs adat" : b ? "üzemelt" : "nem jelentkezett"
                            }`}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-4 min-w-0 flex-1 overflow-hidden rounded-sm">
                  {(d?.hours ?? []).map((v, h) => (
                    <span
                      key={h}
                      className={`h-full flex-1 ${cellColor(v)} ${h % 24 === 0 ? "border-l border-background" : ""}`}
                      title={`${hourLabel.format(new Date(windowStart + h * HOUR_MS))} — ${pct(v)}`}
                    />
                  ))}
                </div>
              )}
              <span className="w-14 shrink-0 text-right text-xs tabular-nums">{pct(score(d))}</span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
