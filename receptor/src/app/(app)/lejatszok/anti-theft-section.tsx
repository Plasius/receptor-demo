"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/dates";
import { buildDeviceStories } from "@/lib/device-stories";
import {
  acceptNetworkAction,
  clearStolenAction,
  markStolenAction,
  saveAlertSettingsAction,
  sendTestAlertMailAction,
} from "@/server/signage/anti-theft-actions";
import type { ActionResult } from "@/server/signage/actions";

export type AntiTheftAlert = {
  id: string;
  deviceId: string;
  assetId: string;
  locationName: string;
  kind: string;
  openedAt: string;
  silentSince: string | null;
  ip: string | null;
  provider: string | null;
  mailedAt: string | null;
  closedAt: string | null;
  resolution: string | null;
};

export type AntiTheftDevice = {
  id: string;
  assetId: string;
  locationName: string;
  hwSerial: string | null;
  hwWifiMac: string | null;
  hwEthMac: string | null;
  hwModel: string | null;
  hwReportedAt: string | null;
  theftReportedAt: string | null;
  providers: string[];
  ipSessions: { ip: string; provider: string | null; networkType: string | null; firstAt: string; lastAt: string }[];
};

export type AntiTheftEvent = { id: string; assetId: string; type: string; label: string; at: string; detail: string | null };

export type AntiTheftView = {
  openAlerts: AntiTheftAlert[];
  recentAlerts: AntiTheftAlert[];
  devices: AntiTheftDevice[];
  events: AntiTheftEvent[];
  settings: { offlineMinutes: number; quietFrom: string; quietTo: string; recipients: string };
  mailEnabled: boolean;
};

const KIND_LABEL: Record<string, string> = {
  playback_errors: "Hibás lejátszás", playback_error_persistent: "Tartós lejátszási hiba", offline: "Nem jelentkezik", foreign_network: "Idegen hálózat" };
const RESOLUTION_LABEL: Record<string, string> = {
  recovered: "rendbe jött", back_online: "Újra él", accepted: "Elfogadva", theft: "Lopásként jelölve" };

function useAction() {
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<ActionResult>, success: string) =>
    startTransition(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.notice ?? success);
      else toast.error(r.error);
    });
  return { pending, run };
}

/**
 * Lejátszók → Lopásvédelem (docs/plan-anti-theft.md): open alerts, stolen
 * screens with their IP history, the asset register, the tamper log and the
 * alert settings. Marking a screen stolen never revokes its key.
 */
export function AntiTheftSection({ view, canEdit, canSettings }: { view: AntiTheftView; canEdit: boolean; canSettings: boolean }) {
  const { pending, run } = useAction();
  const stolen = view.devices.filter((d) => d.theftReportedAt);

  const markStolen = (d: { deviceId?: string; id?: string; assetId: string }) => {
    if (!confirm(`${d.assetId} ellopottként jelölése? Onnantól minden IP-címe és időpontja megmarad (a kulcsa NEM tiltódik le, hogy tovább jelentkezhessen).`)) return;
    run(() => markStolenAction(d.deviceId ?? d.id!), `${d.assetId} ellopottként jelölve.`);
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Riasztások</CardTitle>
          <p className="text-xs text-muted-foreground">
            E-mail megy, ha egy képernyő {view.settings.offlineMinutes} percnél tovább nem jelentkezik (és amikor visszajön), illetve
            azonnal, ha egy eddig sosem használt internetszolgáltatón keresztül jelentkezik — ez a lopásgyanú.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {view.openAlerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nincs nyitott riasztás.</p>
          ) : (
            <AlertTable
              alerts={view.openAlerts}
              actions={(a) =>
                canEdit && (
                  <div className="flex justify-end gap-2">
                    {a.kind === "foreign_network" && (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => acceptNetworkAction(a.id), "Elfogadva — ez a szolgáltató mostantól megszokott.")}>
                        Elfogad
                      </Button>
                    )}
                    {a.kind !== "playback_errors" && a.kind !== "playback_error_persistent" && (
                      <Button size="sm" variant="destructive" disabled={pending} onClick={() => markStolen(a)}>
                        Lopás
                      </Button>
                    )}
                  </div>
                )
              }
            />
          )}
          {view.recentAlerts.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Lezárt riasztások (utolsó {view.recentAlerts.length})</summary>
              <div className="pt-2">
                <AlertTable alerts={view.recentAlerts} />
              </div>
            </details>
          )}
        </CardContent>
      </Card>

      {stolen.length > 0 && (
        <Card className="border-destructive/50">
          <CardHeader>
            <CardTitle>Ellopottként jelölt képernyők</CardTitle>
            <p className="text-xs text-muted-foreground">
              Minden IP-cím időponttal megmarad (nem törlődik 90 nap után). A rendőrség ezzel kérheti ki a szolgáltatótól, kié volt az
              IP-cím az adott időben.
            </p>
          </CardHeader>
          <CardContent className="space-y-6">
            {stolen.map((d) => (
              <div key={d.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span className="font-mono font-medium">{d.assetId}</span> {d.locationName} · jelölve {formatDateTime(d.theftReportedAt!)}
                  </div>
                  <div className="flex gap-2">
                    <a className={buttonVariants({ size: "sm", variant: "outline" })} href={`/api/devices/${d.id}/ip-history`}>
                      IP-előzmény (CSV)
                    </a>
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => {
                          // One stray click on 2026-11-16 cleared DEMO-07-5's theft mark; ask first.
                          if (!window.confirm(`Biztosan visszakerült a(z) ${d.assetId}? Az ellopott jelölés törlődik, a képernyő visszakerül a Lejátszók listájára, és az IP-előzménye ezután 90 nap után törlődik.`)) return;
                          run(() => clearStolenAction(d.id), "Jelölés törölve.");
                        }}
                      >
                        Visszakerült
                      </Button>
                    )}
                  </div>
                </div>
                <IpTable sessions={d.ipSessions} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Eszköznyilvántartás</CardTitle>
            <a className={buttonVariants({ size: "sm", variant: "outline" })} href="/api/devices/asset-register">
              Letöltés (CSV)
            </a>
          </div>
          <p className="text-xs text-muted-foreground">
            A gyári számot és a MAC-címeket a lejátszó maga küldi (a lejátszóalkalmazás következő frissítésétől). Rendőrségnek,
            biztosítónak.
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Azonosító</th>
                <th className="py-1 pr-3 font-medium">Helyszín</th>
                <th className="py-1 pr-3 font-medium">Gyári szám</th>
                <th className="py-1 pr-3 font-medium">Wi-Fi MAC</th>
                <th className="py-1 pr-3 font-medium">Ethernet MAC</th>
                <th className="py-1 pr-3 font-medium">Megszokott szolgáltató</th>
                <th className="py-1 pr-3 font-medium">Utolsó IP</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {view.devices.map((d) => (
                <tr key={d.id} className="border-t">
                  <td className="py-1.5 pr-3 font-mono font-medium">
                    {d.assetId} {d.theftReportedAt && <Badge variant="destructive">Lopás</Badge>}
                  </td>
                  <td className="py-1.5 pr-3">{d.locationName}</td>
                  <td className="py-1.5 pr-3 font-mono">{d.hwSerial ?? "—"}</td>
                  <td className="py-1.5 pr-3 font-mono">{d.hwWifiMac ?? "—"}</td>
                  <td className="py-1.5 pr-3 font-mono">{d.hwEthMac ?? "—"}</td>
                  <td className="py-1.5 pr-3">{d.providers.join(", ") || "—"}</td>
                  <td className="py-1.5 pr-3 font-mono">{d.ipSessions[0]?.ip ?? "—"}</td>
                  <td className="py-1.5 text-right">
                    {canEdit && !d.theftReportedAt && (
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={pending} onClick={() => markStolen(d)}>
                        Lopás jelölése
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <EventLog events={view.events} devices={view.devices} />

      {canSettings && <AlertSettingsCard settings={view.settings} mailEnabled={view.mailEnabled} />}

      <p className="text-xs text-muted-foreground">
        Szolgáltató-azonosítás: <a className="underline" href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a>{" "}
        (helyben, az IP-címek nem kerülnek külső szolgáltatóhoz).
      </p>
    </div>
  );
}

function AlertTable({ alerts, actions }: { alerts: AntiTheftAlert[]; actions?: (a: AntiTheftAlert) => React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-medium">Képernyő</th>
            <th className="py-1 pr-3 font-medium">Riasztás</th>
            <th className="py-1 pr-3 font-medium">Mióta</th>
            <th className="py-1 pr-3 font-medium">IP / szolgáltató</th>
            <th className="py-1 pr-3 font-medium">E-mail</th>
            <th className="py-1 pr-3 font-medium">{actions ? "" : "Lezárva"}</th>
          </tr>
        </thead>
        <tbody>
          {alerts.map((a) => (
            <tr key={a.id} className="border-t">
              <td className="py-1.5 pr-3">
                <span className="font-mono font-medium">{a.assetId}</span> <span className="text-muted-foreground">{a.locationName}</span>
              </td>
              <td className="py-1.5 pr-3">
                <Badge variant={a.kind === "foreign_network" ? "destructive" : "secondary"}>{KIND_LABEL[a.kind] ?? a.kind}</Badge>
              </td>
              <td className="py-1.5 pr-3">{formatDateTime(a.silentSince ?? a.openedAt)}</td>
              <td className="py-1.5 pr-3 font-mono">{a.ip ? `${a.ip} · ${a.provider ?? "?"}` : "—"}</td>
              <td className="py-1.5 pr-3">{a.mailedAt ? formatDateTime(a.mailedAt) : "—"}</td>
              <td className="py-1.5 pr-3">
                {actions ? actions(a) : a.closedAt ? `${formatDateTime(a.closedAt)} · ${RESOLUTION_LABEL[a.resolution ?? ""] ?? ""}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IpTable({ sessions }: { sessions: AntiTheftDevice["ipSessions"] }) {
  if (sessions.length === 0) return <p className="text-xs text-muted-foreground">Még nincs IP-előzmény.</p>;
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted-foreground">
        <tr>
          <th className="py-1 pr-3 font-medium">IP-cím</th>
          <th className="py-1 pr-3 font-medium">Szolgáltató</th>
          <th className="py-1 pr-3 font-medium">Kapcsolat</th>
          <th className="py-1 pr-3 font-medium">Első</th>
          <th className="py-1 pr-3 font-medium">Utolsó</th>
        </tr>
      </thead>
      <tbody>
        {sessions.map((s, i) => (
          <tr key={i} className="border-t">
            <td className="py-1 pr-3 font-mono">{s.ip}</td>
            <td className="py-1 pr-3">{s.provider ?? "—"}</td>
            <td className="py-1 pr-3">{s.networkType ?? "—"}</td>
            <td className="py-1 pr-3">{formatDateTime(s.firstAt)}</td>
            <td className="py-1 pr-3">{formatDateTime(s.lastAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const TONE_DOT = { bad: "bg-red-600", warn: "bg-amber-500", info: "bg-slate-400" } as const;
const clock = new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", hour: "2-digit", minute: "2-digit" });

/** The tamper log as stories: a stop and the boot after it are one row, with how long it lasted and what it means. */
function EventLog({ events, devices }: { events: AntiTheftEvent[]; devices: AntiTheftDevice[] }) {
  const [filter, setFilter] = useState("");
  const [showNightly, setShowNightly] = useState(false);
  const stories = buildDeviceStories(events);
  const nightly = stories.filter((s) => s.nightly).length;
  const shown = stories.filter((s) => (!filter || s.assetId === filter) && (showNightly || !s.nightly));
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Eszköznapló</CardTitle>
          <select className="h-8 rounded-md border bg-background px-2 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Minden képernyő</option>
            {devices.map((d) => (
              <option key={d.id} value={d.assetId}>
                {d.assetId}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-muted-foreground">
          Mi történt a képernyőkkel: áramszünet, újraindítás, internetkimaradás, USB eszköz, karbantartó PIN. Csak napló, riasztás nem megy
          belőle; 90 napig marad meg. Budapesti idő.
        </p>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" className="size-3.5" checked={showNightly} onChange={(e) => setShowNightly(e.target.checked)} />
          Ütemezett éjszakai újraindítások mutatása (04:30–05:30, {nightly} db)
        </label>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">Még nincs esemény.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {shown.map((s) => (
                <tr key={s.id} className="border-t align-top" title={s.raw}>
                  <td className="w-44 py-2 pr-3 whitespace-nowrap tabular-nums">
                    {formatDateTime(s.from)}
                    {s.to && <span className="text-muted-foreground"> – {clock.format(new Date(s.to))}</span>}
                  </td>
                  <td className="w-28 py-2 pr-3 font-mono font-medium whitespace-nowrap">{s.assetId}</td>
                  <td className="py-2 pr-3">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      <span className={`inline-block size-2 rounded-full ${TONE_DOT[s.tone]}`} />
                      {s.title}
                      {s.minutes !== null && <Badge variant="outline">kb. {s.minutes} perc</Badge>}
                    </div>
                    {s.text && <p className="mt-0.5 text-xs text-muted-foreground">{s.text}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

function AlertSettingsCard({ settings, mailEnabled }: { settings: AntiTheftView["settings"]; mailEnabled: boolean }) {
  const { pending, run } = useAction();
  const [form, setForm] = useState({ ...settings, offlineMinutes: String(settings.offlineMinutes) });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Riasztási beállítások</CardTitle>
        <p className="text-xs text-muted-foreground">
          {mailEnabled
            ? "Az e-maileket az noreply@example.com címről küldjük (Google Workspace)."
            : "Ezen a szerveren nincs e-mail küldés (staging vagy hiányzó SMTP beállítás) — a riasztások csak itt látszanak."}
        </p>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveAlertSettingsAction({
                  offlineMinutes: Number(form.offlineMinutes),
                  quietFrom: form.quietFrom,
                  quietTo: form.quietTo,
                  recipients: form.recipients,
                }),
              "Beállítások mentve.",
            );
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="at-minutes">Riasztás ennyi perc csend után</Label>
            <Input id="at-minutes" type="number" min={5} max={1440} value={form.offlineMinutes} onChange={set("offlineMinutes")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="at-recipients">Címzettek (vesszővel elválasztva)</Label>
            <Input id="at-recipients" value={form.recipients} onChange={set("recipients")} placeholder="operator@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Csendes időszak — nem jelentkező képernyőről ekkor nem megy e-mail (üresen: nincs)</Label>
            <div className="flex items-center gap-2">
              <Input className="w-24" value={form.quietFrom} onChange={set("quietFrom")} placeholder="22:00" />
              <span>–</span>
              <Input className="w-24" value={form.quietTo} onChange={set("quietTo")} placeholder="06:00" />
            </div>
            <p className="text-xs text-muted-foreground">Ami reggel is sötét, arról a csendes időszak végén megy az e-mail. Lopásgyanúról mindig azonnal.</p>
          </div>
          <div className="flex items-end gap-2">
            <Button type="submit" disabled={pending}>
              Mentés
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => sendTestAlertMailAction(), "Teszt e-mail elküldve.")}>
              Teszt e-mail
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
