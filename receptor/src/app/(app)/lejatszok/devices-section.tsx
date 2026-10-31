"use client";

import { useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { pinState } from "./pin-state";
import Link from "next/link";
import { toast } from "sonner";
import { Download, List, Map as MapIcon } from "lucide-react";
import {
  createDeviceAction,
  updateDeviceAction,
  deleteDeviceAction,
  createDeviceCapexAction,
  updateDeviceCapexAction,
  deleteDeviceCapexAction,
} from "@/server/masterdata/actions";
import {
  issueRegistrationTokenAction,
  revokePlayerAction,
  getRegistrationTokenAction,
  simulatePlayerReportAction,
  requestScreenshotAction,
  setVolumeAction,
  setBrightnessAction,
  rebootDeviceAction,
  type ActionResult,
  getScreenshotStatusAction,
  type ScreenshotStatus,
} from "@/server/signage/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatMoney, toMajor } from "@/lib/money";
import { hu } from "@/lib/hu";

type DeviceCapex = {
  id: string;
  purchaseMinor: number;
  installationMinor: number;
  cablingMinor: number;
  ancillaryMinor: number;
  totalMinor: number;
  usefulLifeMonths: number;
  purchaseDate: string;
  monthlyAmortizationMinor: number;
  supplierDocumentId: string | null;
  notes: string | null;
};

/**
 * One row, both faces of the same physical screen: inventory/CAPEX (what an
 * operator enters once when a screen is bought and installed) and runtime
 * telemetry (what the screen itself reports every heartbeat). These used to
 * be two separate pages — Lejátszók and Eszközök — but they describe the
 * exact same set of rows, just at different moments in a device's life, so
 * keeping them apart only meant cross-linking two tables that always needed
 * to agree with each other.
 */
export type Device = {
  id: string;
  assetId: string;
  locationId: string;
  locationName: string;
  networkId: string;
  networkName: string;
  deviceTypeId: string;
  deviceTypeName: string;
  resolutionWidth: number;
  resolutionHeight: number;
  active: boolean;
  warrantyUntil: string | null;
  playerIdentifier: string | null;
  routerIdentifier: string | null;
  simIdentifier: string | null;
  latitude: number | null;
  longitude: number | null;
  capex: DeviceCapex[];
  // Runtime (self-reported, never edited by an operator)
  status: "unregistered" | "online" | "offline";
  lastSeenAt: string | null;
  lastSeenIp: string | null;
  playerAppVersion: string | null;
  clockOffsetSec: number | null;
  clockDriftWarning: boolean;
  playlistUpToDate: boolean | null;
  freeStorageBytes: number | null;
  uptimeSec: number | null;
  networkType: string | null;
  lastPlaybackError: string | null;
  hasPendingRegistrationToken: boolean;
  registrationTokenExpiresAt: string | null;
  bandwidthLast7DaysBytes: number;
  bandwidthLast30DaysBytes: number;
  audioPercent: number | null;
  pendingVolumePercent: number | null;
  brightnessPercent: number | null;
  pendingBrightnessPercent: number | null;
  rebootPendingSince: string | null;
  rebootExpiredAt: string | null;
  lastRemoteRebootAt: string | null;
  lastConnectivityRebootAt: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  online: "Online",
  offline: "Offline",
  unregistered: "Nincs regisztrálva",
};
const STATUS_VARIANT: Record<string, "default" | "destructive" | "outline"> = {
  online: "default",
  offline: "destructive",
  unregistered: "outline",
};

function gb(bytes: number | null): string {
  if (bytes === null) return "—";
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function bandwidth(bytes: number): string {
  return bytes === 0 ? "—" : gb(bytes);
}

function uptime(sec: number | null): string {
  if (sec === null) return "—";
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  return days > 0 ? `${days} nap ${hours} óra` : `${hours} óra`;
}

// Leaflet touches `window` at import time, so it cannot run during SSR —
// the map is only ever needed after an operator opts into it client-side.
const DeviceMap = dynamic(() => import("./device-map").then((m) => m.DeviceMap), {
  ssr: false,
  loading: () => (
    <div className="flex h-[600px] items-center justify-center rounded-md border text-sm text-muted-foreground">
      Térkép betöltése…
    </div>
  ),
});

type Option = { id: string; name: string };

function DeviceForm({
  device,
  locations,
  deviceTypes,
  onSubmit,
  pending,
}: {
  device?: Device;
  locations: (Option & { networkName: string })[];
  deviceTypes: Option[];
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="assetId">Azonosító</Label>
        <Input id="assetId" name="assetId" defaultValue={device?.assetId} placeholder="pl. VBX-NYUG-01" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="locationId">{hu.location.singular}</Label>
        <Select
          name="locationId"
          items={Object.fromEntries(locations.map((l) => [l.id, `${l.name} (${l.networkName})`]))}
          defaultValue={device?.locationId ?? locations[0]?.id}
        >
          <SelectTrigger id="locationId" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {locations.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name} ({l.networkName})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="deviceTypeId">{hu.deviceType.singular}</Label>
        <Select
          name="deviceTypeId"
          items={Object.fromEntries(deviceTypes.map((d) => [d.id, d.name]))}
          defaultValue={device?.deviceTypeId ?? deviceTypes[0]?.id}
        >
          <SelectTrigger id="deviceTypeId" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {deviceTypes.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ResolutionFields width={device?.resolutionWidth} height={device?.resolutionHeight} />
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="warrantyUntilRaw">Garancia lejárata</Label>
          <Input
            id="warrantyUntilRaw"
            name="warrantyUntilRaw"
            type="date"
            defaultValue={device?.warrantyUntil ?? ""}
          />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-4">
        <div className="space-y-2">
          <Label htmlFor="playerIdentifier">Lejátszó azonosító</Label>
          <Input id="playerIdentifier" name="playerIdentifier" defaultValue={device?.playerIdentifier ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="routerIdentifier">Router azonosító</Label>
          <Input id="routerIdentifier" name="routerIdentifier" defaultValue={device?.routerIdentifier ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="simIdentifier">SIM azonosító</Label>
          <Input id="simIdentifier" name="simIdentifier" defaultValue={device?.simIdentifier ?? ""} />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Switch id="active" name="active" defaultChecked={device?.active ?? true} value="true" />
        <Label htmlFor="active">{hu.common.active}</Label>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CapexForm({ deviceId, capex, documents, onSubmit, pending }: {
  deviceId: string;
  capex?: DeviceCapex;
  documents: Option[];
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <input type="hidden" name="deviceId" value={deviceId} />
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`purchase-${deviceId}`}>Vételár</Label>
          <MoneyInput
            id={`purchase-${deviceId}`}
            name="purchaseMajor"
            defaultValue={capex ? toMajor(capex.purchaseMinor) : undefined}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`install-${deviceId}`}>Telepítés</Label>
          <MoneyInput
            id={`install-${deviceId}`}
            name="installationMajor"
            defaultValue={capex ? toMajor(capex.installationMinor) : 0}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`cabling-${deviceId}`}>Kábelezés</Label>
          <MoneyInput
            id={`cabling-${deviceId}`}
            name="cablingMajor"
            defaultValue={capex ? toMajor(capex.cablingMinor) : 0}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`ancillary-${deviceId}`}>Egyéb</Label>
          <MoneyInput
            id={`ancillary-${deviceId}`}
            name="ancillaryMajor"
            defaultValue={capex ? toMajor(capex.ancillaryMinor) : 0}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`life-${deviceId}`}>Élettartam (hónap)</Label>
          <Input
            id={`life-${deviceId}`}
            name="usefulLifeMonths"
            type="number"
            min={1}
            defaultValue={capex?.usefulLifeMonths ?? 36}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`date-${deviceId}`}>Vásárlás dátuma</Label>
          <Input id={`date-${deviceId}`} name="purchaseDate" type="date" defaultValue={capex?.purchaseDate} required />
        </div>
      </div>
      {documents.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor={`doc-${deviceId}`}>Beszállítói számla (opcionális)</Label>
          <Select
            name="supplierDocumentId"
            items={Object.fromEntries(documents.map((d) => [d.id, d.name]))}
            defaultValue={capex?.supplierDocumentId ?? undefined}
          >
            <SelectTrigger id={`doc-${deviceId}`} className="w-full">
              <SelectValue placeholder="Nincs kiválasztva" />
            </SelectTrigger>
            <SelectContent>
              {documents.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={`notes-${deviceId}`}>{hu.common.notes}</Label>
        <Input id={`notes-${deviceId}`} name="notes" defaultValue={capex?.notes ?? ""} />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CapexDialog({ device, documents }: { device: Device; documents: Option[] }) {
  const [open, setOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<DeviceCapex | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createDeviceCapexAction(formData);
      if (result.ok) toast.success("Beruházási tétel rögzítve.");
      else toast.error(result.error);
    });
  }

  function handleUpdate(formData: FormData) {
    startTransition(async () => {
      if (!editTarget) return;
      const result = await updateDeviceCapexAction(editTarget.id, formData);
      if (result.ok) {
        toast.success("Beruházási tétel frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      const result = await deleteDeviceCapexAction(id);
      if (result.ok) toast.success("Beruházási tétel törölve.");
      else toast.error(result.error);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setEditTarget(null);
      }}
    >
      <DialogTrigger render={<Button readOnlySafe variant="outline" size="sm">Beruházás ({device.capex.length})</Button>} />
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Beruházás (CAPEX) — {device.assetId}</DialogTitle>
        </DialogHeader>
        {editTarget ? (
          <CapexForm
            deviceId={device.id}
            capex={editTarget}
            documents={documents}
            onSubmit={handleUpdate}
            pending={pending}
          />
        ) : (
          <>
            {device.capex.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Vásárlás</TableHead>
                    <TableHead>Összesen</TableHead>
                    <TableHead>Élettartam</TableHead>
                    <TableHead>Havi écsökkenés</TableHead>
                    <TableHead className="text-right">{hu.common.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {device.capex.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>{formatDate(c.purchaseDate)}</TableCell>
                      <TableCell>{formatMoney(c.totalMinor)}</TableCell>
                      <TableCell>{c.usefulLifeMonths} hó</TableCell>
                      <TableCell>{formatMoney(c.monthlyAmortizationMinor)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button variant="outline" size="sm" disabled={pending} onClick={() => setEditTarget(c)}>
                            {hu.common.edit}
                          </Button>
                          <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleDelete(c.id)}>
                            {hu.common.delete}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <CapexForm deviceId={device.id} documents={documents} onSubmit={handleCreate} pending={pending} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

type LevelControl = {
  label: string;
  /** Lower-case form for messages. */
  noun: string;
  min: number;
  reported: number | null;
  pendingTarget: number | null;
  action: (deviceId: string, percent: number) => Promise<ActionResult>;
  hint: string;
};

/**
 * Remote volume (player v67+) and brightness: each queues a heartbeat command
 * (`setVolume` / `setBrightness`). The level shown is what the player reports
 * back — a technician may also change it on site — and "beállítás folyamatban"
 * means the command still waits for the player's confirmation (expires after 5 minutes).
 */
export function LevelDialog({ device, control }: { device: Device; control: LevelControl }) {
  const { label, noun, min, reported, pendingTarget, action, hint } = control;
  const initial = () => pendingTarget ?? reported ?? 50;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initial);
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      const result = await action(device.id, value);
      if (result.ok) {
        toast.success(`${label}-beállítás elküldve (${value}%) — a lejátszó a következő életjelnél alkalmazza.`);
        setOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setValue(initial());
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm">{label}</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {label} — {device.assetId}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          Jelenlegi (a lejátszó szerint): <strong>{reported === null ? "—" : `${reported}%`}</strong>
          {pendingTarget !== null && (
            <span className="text-amber-700 dark:text-amber-400"> · beállítás folyamatban ({pendingTarget}%)</span>
          )}
        </p>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={min}
            max={100}
            step={5}
            value={value}
            onChange={(e) => setValue(Number(e.target.value))}
            className="flex-1"
            aria-label={label}
          />
          <Input
            type="number"
            min={min}
            max={100}
            value={value}
            onChange={(e) => setValue(Math.max(min, Math.min(100, Math.round(Number(e.target.value) || 0))))}
            className="w-20"
          />
          <span className="text-sm">%</span>
        </div>
        <p className="text-xs text-muted-foreground">{hint}</p>
        {device.status === "offline" && (
          <p className="text-xs text-destructive">
            Az eszköz jelenleg offline — a {noun}-beállítás 5 percen belül lejár, ha nem tér vissza.
          </p>
        )}
        <DialogFooter>
          <Button disabled={pending} onClick={save}>
            Beállítás
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const volumeControl = (d: Device): LevelControl => ({
  label: "Hangerő",
  noun: "hangerő",
  min: 0,
  reported: d.audioPercent,
  pendingTarget: d.pendingVolumePercent,
  action: setVolumeAction,
  hint: "0% = néma. Régebbi lejátszó (v67 előtti) a parancsot figyelmen kívül hagyja; a helyszínen távirányítóval is állítható, ezért mindig a lejátszó által jelentett értéket mutatjuk.",
});

export const brightnessControl = (d: Device): LevelControl => ({
  label: "Fényerő",
  noun: "fényerő",
  min: 10,
  reported: d.brightnessPercent,
  pendingTarget: d.pendingBrightnessPercent,
  action: setBrightnessAction,
  hint: "Legalább 10%, hogy a képernyő véletlenül se sötétüljön el. A gyári érték 50%. Régebbi lejátszó a parancsot figyelmen kívül hagyja; mindig a lejátszó által jelentett értéket mutatjuk.",
});

/**
 * Remote reboot (heartbeat `reboot`): asks first, because the screen goes dark
 * for about a minute. The player confirms on its first heartbeat after coming
 * back; an on-site maintenance window makes it skip the command (it expires).
 * Also the quickest way to land a new player release on one screen: the player
 * checks for updates about a minute after a remote reboot.
 */
export function RebootDialog({ device }: { device: Device }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function reboot() {
    startTransition(async () => {
      const result = await rebootDeviceAction(device.id);
      if (result.ok) {
        toast.success("Újraindítás elküldve — a lejátszó a következő életjelnél újraindul, kb. 1–2 perc múlva jelentkezik újra.");
        setOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm">Újraindítás</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Újraindítás — {device.assetId}</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          A kijelző kb. 1 percre elsötétül, utána magától folytatja a lejátszást. A lejátszó újraindulás után azonnal
          frissítést is keres.
        </p>
        <p className="text-xs text-muted-foreground">
          Ha a helyszínen éppen karbantartás folyik (PIN-nel nyitott karbantartási ablak), a lejátszó kihagyja, és a kérés
          5 perc múlva lejár. Régebbi lejátszó (0.2.93 előtti) a parancsot figyelmen kívül hagyja.
        </p>
        {device.status === "offline" && (
          <p className="text-xs text-destructive">Az eszköz jelenleg offline — a kérés 5 percen belül lejár, ha nem tér vissza.</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Mégse
          </Button>
          <Button disabled={pending} onClick={reboot}>
            Újraindítás most
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Latest on-demand screenshot. Nothing polls: opening the dialog reads the
 * status once, "Új képernyőkép kérése" queues a command the device answers on
 * its next heartbeat, and "Frissítés" re-reads on demand.
 */
export function ScreenshotDialog({ device, canEdit }: { device: Device; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ScreenshotStatus | null>(null);
  const [pending, startTransition] = useTransition();

  function load() {
    startTransition(async () => setStatus(await getScreenshotStatusAction(device.id)));
  }

  function request() {
    startTransition(async () => {
      const result = await requestScreenshotAction(device.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Kérés elküldve — az eszköz a következő életjelnél (legfeljebb ~1 perc) válaszol.");
      setStatus(await getScreenshotStatusAction(device.id));
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) load();
      }}
    >
      <DialogTrigger render={<Button readOnlySafe variant="outline" size="sm">Képernyőkép</Button>} />
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Képernyőkép — {device.assetId}</DialogTitle>
        </DialogHeader>
        <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border bg-muted text-sm text-muted-foreground">
          {status?.capturedAt ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/devices/${device.id}/screenshot?v=${encodeURIComponent(status.capturedAt)}`}
              alt={`${device.assetId} képernyőképe`}
              className="size-full object-contain"
            />
          ) : (
            "Még nincs képernyőkép."
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {status?.capturedAt ? `4 képkocka, 2 mp · készült: ${formatDateTime(status.capturedAt)}` : "—"}
          {status?.pendingSince &&
            ` · Kérés függőben (${formatDateTime(status.pendingSince)}) — az eszköz a következő életjelnél válaszol, utána Frissítés.`}
        </p>
        {device.status === "offline" && (
          <p className="text-xs text-destructive">Az eszköz jelenleg offline — a kérés nem fog teljesülni, amíg vissza nem tér.</p>
        )}
        <DialogFooter>
          <Button readOnlySafe variant="outline" disabled={pending} onClick={load}>
            Frissítés
          </Button>
          {canEdit && (
            <Button disabled={pending} onClick={request}>
              Új képernyőkép kérése
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DevicesSection({
  devices,
  locations,
  deviceTypes,
  documents,
  canEdit,
  canSimulate,
}: {
  devices: Device[];
  locations: (Option & { networkName: string })[];
  deviceTypes: Option[];
  documents: Option[];
  canEdit: boolean;
  canSimulate: boolean;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Device | null>(null);
  const [tokenDialog, setTokenDialog] = useState<{ assetId: string; token: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [view, setView] = useState<"list" | "map">("list");

  const mappable = devices.filter(
    (d): d is Device & { latitude: number; longitude: number } => d.latitude !== null && d.longitude !== null,
  );
  const offline = devices.filter((d) => d.status === "offline");
  const drifting = devices.filter((d) => d.clockDriftWarning);
  const stale = devices.filter((d) => d.playlistUpToDate === false);

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createDeviceAction(formData);
      if (result.ok) {
        toast.success("Eszköz létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleUpdate(id: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateDeviceAction(id, formData);
      if (result.ok) {
        toast.success("Eszköz frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      const result = await deleteDeviceAction(id);
      if (result.ok) toast.success("Eszköz törölve.");
      else toast.error(result.error);
    });
  }

  function handleIssue(device: Device) {
    startTransition(async () => {
      const issued = await issueRegistrationTokenAction(device.id);
      if (!issued.ok) {
        toast.error(issued.error);
        return;
      }
      const revealed = await getRegistrationTokenAction(device.id);
      if (revealed.ok) setTokenDialog({ assetId: device.assetId, token: revealed.token });
      else toast.error(revealed.error);
    });
  }

  function handleShow(device: Device) {
    startTransition(async () => {
      const revealed = await getRegistrationTokenAction(device.id);
      if (revealed.ok) setTokenDialog({ assetId: device.assetId, token: revealed.token });
      else toast.error(revealed.error);
    });
  }

  function handleSimulate(device: Device) {
    startTransition(async () => {
      const result = await simulatePlayerReportAction(device.id);
      if (result.ok) toast.success(`${device.assetId}: szimulált jelentés rögzítve.`);
      else toast.error(result.error);
    });
  }

  function handleRevoke(device: Device) {
    startTransition(async () => {
      const result = await revokePlayerAction(device.id);
      if (result.ok) toast.success("Hozzáférés visszavonva.");
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-4">
      {(offline.length > 0 || drifting.length > 0 || stale.length > 0) && (
        <Card className="border-destructive">
          <CardContent className="space-y-1 pt-6 text-sm">
            {offline.length > 0 && (
              <p className="font-medium text-destructive">
                {offline.length} képernyő offline: {offline.map((d) => d.assetId).join(", ")}
              </p>
            )}
            {stale.length > 0 && (
              <p>
                {stale.length} képernyőn nem a jelenlegi lista fut (a lefoglalt tartalom még nincs élőben):{" "}
                {stale.map((d) => d.assetId).join(", ")}
              </p>
            )}
            {drifting.length > 0 && (
              <p>
                {drifting.length} képernyő órája elcsúszott — a lejátszási bizonyíték időbélyege megbízhatatlan:{" "}
                {drifting.map((d) => d.assetId).join(", ")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {canSimulate && (
        <Card>
          <CardContent className="pt-6 text-sm">
            <p className="font-medium">Fejlesztői szimuláció</p>
            <p className="text-muted-foreground">
              A „Szimulált jelentés” gomb úgy viselkedik, mintha az adott képernyőn futna az Android lejátszó:
              heartbeat-et küld, és a hónap eddig eltelt óráira lejátszási adatot ír a hálózat aktív, kreatívval
              ellátott kampányaira. Így a háttérfeladatok és a teljesítés-nézet az Android app elkészülte előtt is
              végigpróbálhatók. A szimulált sorok tartósan meg vannak jelölve (<code>externalRef = SIMULATED</code>),
              és éles környezetben a funkció nem fut le.
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>
              {hu.nav.lejatszok}{" "}
              <span className="ml-1 text-sm font-normal text-muted-foreground">
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  {devices.filter((d) => d.status === "online").length}
                </span>{" "}
                / {devices.length} online
              </span>
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Törzsadat, beruházás és futásidejű állapot — ugyanaz a képernyő, egy sorban.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a className={buttonVariants({ size: "sm", variant: "outline" })} href="/api/devices/player-types">
              <Download className="size-4" />
              Excel
            </a>
            <div className="flex rounded-md border p-0.5">
              <Button
                readOnlySafe
                variant={view === "list" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setView("list")}
                aria-pressed={view === "list"}
              >
                <List className="size-4" />
                Lista
              </Button>
              <Button
                readOnlySafe
                variant={view === "map" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setView("map")}
                aria-pressed={view === "map"}
              >
                <MapIcon className="size-4" />
                Térkép
              </Button>
            </div>
            <Dialog open={createOpen} onOpenChange={setCreateOpen}>
              <DialogTrigger render={<Button size="sm">Új eszköz</Button>} />
              <DialogContent className="max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Új eszköz</DialogTitle>
                </DialogHeader>
                <DeviceForm locations={locations} deviceTypes={deviceTypes} onSubmit={handleCreate} pending={pending} />
              </DialogContent>
            </Dialog>
          </div>
        </CardHeader>
        <CardContent>
          {view === "map" ? (
            <DeviceMap
              devices={mappable.map((d) => ({
                id: d.id,
                assetId: d.assetId,
                locationName: d.locationName,
                networkName: d.networkName,
                active: d.active,
                state: pinState(d),
                latitude: d.latitude,
                longitude: d.longitude,
              }))}
              onSelect={(id) => {
                const device = devices.find((d) => d.id === id);
                if (device) setEditTarget(device);
              }}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Képernyő</TableHead>
                  <TableHead>{hu.common.status}</TableHead>
                  <TableHead>Utoljára látva</TableHead>
                  <TableHead>Futó lista</TableHead>
                  <TableHead>Egészség</TableHead>
                  <TableHead>Adatforgalom (7/30 nap)</TableHead>
                  <TableHead className="text-right">{hu.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {devices.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground">
                      {hu.common.noData}
                    </TableCell>
                  </TableRow>
                )}
                {devices.map((d) => (
                  <TableRow key={d.id}>
                    {/* Identity, place and hardware in one cell, so the table fits a laptop window. */}
                    <TableCell className="min-w-[8rem]">
                      <p className="font-mono text-xs font-medium">{d.assetId}</p>
                      <p className="[overflow-wrap:anywhere]">{d.locationName}</p>
                      <p className="text-xs text-muted-foreground">
                        {d.deviceTypeName} · {d.resolutionWidth}×{d.resolutionHeight} · {d.networkName}
                      </p>
                      {d.playerAppVersion && <p className="text-xs text-muted-foreground">v{d.playerAppVersion}</p>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[d.status]}>{STATUS_LABEL[d.status]}</Badge>
                      {!d.active && <p className="text-xs text-muted-foreground">inaktív törzsadat</p>}
                    </TableCell>
                    <TableCell className="text-xs">
                      {d.lastSeenAt ? formatDateTime(d.lastSeenAt) : "—"}
                      {d.lastSeenIp && <p className="text-muted-foreground">{d.lastSeenIp}</p>}
                      {d.clockDriftWarning && <p className="text-destructive">óra-eltérés: {d.clockOffsetSec} mp</p>}
                    </TableCell>
                    <TableCell className="text-xs">
                      {d.playlistUpToDate === null && <span className="text-muted-foreground">—</span>}
                      {d.playlistUpToDate === true && <Badge variant="default">naprakész</Badge>}
                      {d.playlistUpToDate === false && <Badge variant="destructive">elavult</Badge>}
                    </TableCell>
                    <TableCell className="text-xs">
                      <p>tárhely: {gb(d.freeStorageBytes)}</p>
                      <p>üzemidő: {uptime(d.uptimeSec)}</p>
                      <p>
                        hangerő: {d.audioPercent === null ? "—" : `${d.audioPercent}%`}
                        {d.pendingVolumePercent !== null && (
                          <span className="text-amber-700 dark:text-amber-400">
                            {" "}
                            · beállítás folyamatban ({d.pendingVolumePercent}%)
                          </span>
                        )}
                      </p>
                      {d.rebootPendingSince && (
                        <p className="text-amber-700 dark:text-amber-400">
                          újraindítás folyamatban ({formatDateTime(d.rebootPendingSince)})
                        </p>
                      )}
                      {d.rebootExpiredAt && (
                        <p className="text-destructive">
                          újraindítás nem történt meg ({formatDateTime(d.rebootExpiredAt)}) — karbantartás folyt vagy offline volt
                        </p>
                      )}
                      {!d.rebootPendingSince && !d.rebootExpiredAt && d.lastRemoteRebootAt && (
                        <p>utolsó távoli újraindítás: {formatDateTime(d.lastRemoteRebootAt)}</p>
                      )}
                      {d.lastConnectivityRebootAt && (
                        <p>
                          utolsó önújraindítás kapcsolatvesztés miatt: {formatDateTime(d.lastConnectivityRebootAt)}
                        </p>
                      )}
                      <p>
                        fényerő: {d.brightnessPercent === null ? "—" : `${d.brightnessPercent}%`}
                        {d.pendingBrightnessPercent !== null && (
                          <span className="text-amber-700 dark:text-amber-400">
                            {" "}
                            · beállítás folyamatban ({d.pendingBrightnessPercent}%)
                          </span>
                        )}
                      </p>
                      {d.networkType && <p>{d.networkType}</p>}
                      {d.lastPlaybackError && <p className="text-destructive">{d.lastPlaybackError}</p>}
                    </TableCell>
                    <TableCell className="text-xs">
                      <p>7 nap: {bandwidth(d.bandwidthLast7DaysBytes)}</p>
                      <p>30 nap: {bandwidth(d.bandwidthLast30DaysBytes)}</p>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {canEdit && d.hasPendingRegistrationToken && (
                          <Button variant="outline" size="sm" disabled={pending} onClick={() => handleShow(d)}>
                            Token megjelenítése
                          </Button>
                        )}
                        {canEdit && (
                          <Button variant="outline" size="sm" disabled={pending} onClick={() => handleIssue(d)}>
                            {d.status === "unregistered" ? "Token generálása" : "Újraregisztrálás"}
                          </Button>
                        )}
                        {canEdit && d.status !== "unregistered" && (
                          <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleRevoke(d)}>
                            Visszavonás
                          </Button>
                        )}
                        {canSimulate && canEdit && (
                          <Button variant="secondary" size="sm" disabled={pending} onClick={() => handleSimulate(d)}>
                            Szimulált jelentés
                          </Button>
                        )}
                        {d.status !== "unregistered" && <ScreenshotDialog device={d} canEdit={canEdit} />}
                        {d.status !== "unregistered" && canEdit && <LevelDialog device={d} control={volumeControl(d)} />}
                        {d.status !== "unregistered" && canEdit && (
                          <LevelDialog device={d} control={brightnessControl(d)} />
                        )}
                        {d.status !== "unregistered" && canEdit && <RebootDialog device={d} />}
                        <Button
                          variant="outline"
                          size="sm"
                          nativeButton={false}
                          render={<Link href={`/kampanyok?tab=foglaltsag&network=${d.networkId}&screen=${d.locationId}`}>Naptár</Link>}
                        />
                        <CapexDialog device={d} documents={documents} />
                        <Button variant="outline" size="sm" onClick={() => setEditTarget(d)}>
                          {hu.common.edit}
                        </Button>
                        <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleDelete(d.id)}>
                          {hu.common.delete}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Eszköz szerkesztése — {editTarget?.assetId}</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <DeviceForm
              device={editTarget}
              locations={locations}
              deviceTypes={deviceTypes}
              onSubmit={(fd) => handleUpdate(editTarget.id, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={tokenDialog !== null} onOpenChange={(open) => !open && setTokenDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Regisztrációs token — {tokenDialog?.assetId}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Vigye át ezt a lejátszó alkalmazásba. Egyszer használható, és 7 nap múlva lejár.
          </p>
          <code className="block break-all rounded-md bg-muted p-3 font-mono text-sm">{tokenDialog?.token}</code>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The two screen sizes the fleet uses; each gets its own renditions of every creative. */
const SCREEN_PRESETS = [
  { label: "Full HD álló", widthPx: 1080, heightPx: 1920 },
  { label: "UHD álló", widthPx: 2160, heightPx: 3840 },
];

/**
 * Screen resolution: decides which copy of each creative this screen
 * downloads (a Full HD screen never gets the 4K file).
 */
function ResolutionFields({ width, height }: { width?: number; height?: number }) {
  const [w, setW] = useState(String(width ?? 1080));
  const [h, setH] = useState(String(height ?? 1920));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Label>Képernyő felbontása</Label>
        {SCREEN_PRESETS.map((p) => {
          const active = w === String(p.widthPx) && h === String(p.heightPx);
          return (
            <Button
              key={p.label}
              type="button"
              size="sm"
              variant={active ? "default" : "outline"}
              onClick={() => {
                setW(String(p.widthPx));
                setH(String(p.heightPx));
              }}
            >
              {p.label} ({p.widthPx}×{p.heightPx})
            </Button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="resolutionWidth">Szélesség (px)</Label>
          <Input
            id="resolutionWidth"
            name="resolutionWidth"
            type="number"
            min={1}
            value={w}
            onChange={(e) => setW(e.target.value)}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="resolutionHeight">Magasság (px)</Label>
          <Input
            id="resolutionHeight"
            name="resolutionHeight"
            type="number"
            min={1}
            value={h}
            onChange={(e) => setH(e.target.value)}
            required
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Ehhez igazítjuk a letöltött kreatívot: Full HD képernyő a Full HD változatot kapja, nem a 4K-t.
      </p>
    </div>
  );
}
