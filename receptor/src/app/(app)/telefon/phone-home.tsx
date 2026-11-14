"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { pinState, type PinState } from "../lejatszok/pin-state";
import {
  LevelDialog,
  RebootDialog,
  ScreenshotDialog,
  brightnessControl,
  volumeControl,
  type Device,
} from "../lejatszok/devices-section";
import { PushCard } from "./push-card";

type Alert = {
  id: string;
  kind: string;
  since: string;
  assetId: string;
  locationName: string;
  provider: string | null;
  ip: string | null;
};

const DOT: Record<PinState, string> = {
  offline: "bg-red-600",
  stale: "bg-amber-400",
  ok: "bg-emerald-500",
  unknown: "bg-gray-400",
};
const STATE_LABEL: Record<PinState, string> = {
  offline: "offline",
  stale: "lista nem friss",
  ok: "rendben",
  unknown: "nincs adat",
};
const ORDER: Record<PinState, number> = { offline: 0, stale: 1, unknown: 2, ok: 3 };

/** "3 perce", "2 órája", "5 napja" — when a screen last checked in. */
function ago(iso: string | null, now: number): string {
  if (!iso) return "még soha";
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "most";
  if (min < 60) return `${min} perce`;
  if (min < 48 * 60) return `${Math.round(min / 60)} órája`;
  return `${Math.round(min / 1440)} napja`;
}

/**
 * Screens-first phone view. Refreshes itself every minute while open (the
 * installed app is often left open), problems are listed first, and each
 * screen has the same remote controls as Lejátszók.
 */
export function PhoneHome({
  devices,
  alerts,
  canEdit,
  pushKey,
  loadedAt,
}: {
  devices: Device[];
  alerts: Alert[];
  canEdit: boolean;
  pushKey: string | null;
  loadedAt: string;
}) {
  const router = useRouter();
  const [onlyProblems, setOnlyProblems] = useState(false);
  const now = new Date(loadedAt).getTime();

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => clearInterval(t);
  }, [router]);

  const registered = devices.filter((d) => d.status !== "unregistered");
  const online = registered.filter((d) => d.status === "online").length;
  const rows = useMemo(
    () =>
      registered
        .map((d) => ({ d, state: pinState(d) }))
        .sort(
          (a, b) =>
            ORDER[a.state] - ORDER[b.state] ||
            Number(b.d.playbackErrorPersistent) - Number(a.d.playbackErrorPersistent) ||
            a.d.assetId.localeCompare(b.d.assetId),
        ),
    [registered],
  );
  // A playback error counts as a problem even when the screen is online and up to date
  // (DEMO-07-1, 2026-10-30: online, "naprakész", but black on every video slot).
  const problems = rows.filter((r) => r.state !== "ok" || r.d.playbackErrorPersistent);
  const shown = onlyProblems ? problems : rows;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-4xl font-semibold tabular-nums">
            {online} <span className="text-2xl text-muted-foreground">/ {registered.length}</span>
          </p>
          <p className="text-sm text-muted-foreground">képernyő online · frissítve {formatDateTime(loadedAt).slice(-5)}</p>
        </div>
        <Button readOnlySafe variant="outline" size="sm" onClick={() => router.refresh()}>
          <RefreshCw className="size-4" />
          Frissítés
        </Button>
      </div>

      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((a) => (
            <Link key={a.id} href="/lejatszok" className="block">
              <Card className={cn("border-l-4", a.kind === "foreign_network" ? "border-l-red-600" : "border-l-amber-500")}>
                <CardContent className="py-3 text-sm">
                  <p className="font-semibold">
                    {a.kind === "foreign_network" ? "Lopásgyanú" : a.kind === "playback_errors" ? "Hibás lejátszás" : a.kind === "playback_error_persistent" ? "Tartós lejátszási hiba" : "Nem jelentkezik"}: {a.assetId}
                  </p>
                  <p className="text-muted-foreground">
                    {a.locationName} · {formatDateTime(a.since)} óta
                    {a.kind === "foreign_network" && a.provider ? ` · ${a.provider} (${a.ip})` : ""}
                  </p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <PushCard publicKey={pushKey} />

      <div className="flex gap-2">
        <Button readOnlySafe size="sm" variant={onlyProblems ? "ghost" : "secondary"} onClick={() => setOnlyProblems(false)}>
          Mind ({rows.length})
        </Button>
        <Button readOnlySafe size="sm" variant={onlyProblems ? "secondary" : "ghost"} onClick={() => setOnlyProblems(true)}>
          Problémás ({problems.length})
        </Button>
      </div>

      {shown.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Minden képernyő rendben.</p>}

      <div className="space-y-2">
        {shown.map(({ d, state }) => (
          <Card key={d.id}>
            <CardContent className="space-y-2 py-3">
              <div className="flex items-start gap-3">
                <span className={cn("mt-1.5 size-3 shrink-0 rounded-full", DOT[state])} />
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold">{d.assetId}</p>
                  <p className="truncate text-sm text-muted-foreground">{d.locationName}</p>
                </div>
                <div className="text-right text-xs text-muted-foreground">
                  <p className={cn(state === "offline" && "font-medium text-destructive")}>{STATE_LABEL[state]}</p>
                  <p>{ago(d.lastSeenAt, now)}</p>
                </div>
              </div>
              {d.playbackErrorPersistent && (
                <p className="text-xs font-medium break-all text-destructive">
                  Lejátszási hiba (2 órája tart): {d.lastPlaybackError} — nézz rá képernyőképpel
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {d.playerAppVersion ? `v${d.playerAppVersion}` : "—"}
                {" · "}hang {d.audioPercent ?? "—"}%{" · "}fény {d.brightnessPercent ?? "—"}%
                {d.pendingVolumePercent !== null || d.pendingBrightnessPercent !== null ? " · beállítás folyamatban" : ""}
                {d.rebootPendingSince ? " · újraindítás folyamatban" : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <ScreenshotDialog device={d} canEdit={canEdit} />
                {canEdit && <LevelDialog device={d} control={volumeControl(d)} />}
                {canEdit && <LevelDialog device={d} control={brightnessControl(d)} />}
                {canEdit && <RebootDialog device={d} />}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="pt-2 text-center text-xs text-muted-foreground">
        Minden más a menüben (bal felső sarok). <Link className="underline" href="/lejatszok">Lejátszók teljes nézet</Link>
      </p>
    </div>
  );
}
