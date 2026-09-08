"use client";

import { useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { List, Map as MapIcon } from "lucide-react";
import {
  createDeviceAction,
  updateDeviceAction,
  deleteDeviceAction,
  createDeviceCapexAction,
  deleteDeviceCapexAction,
} from "@/server/masterdata/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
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

type Device = {
  id: string;
  assetId: string;
  locationId: string;
  locationName: string;
  networkName: string;
  deviceTypeId: string;
  deviceTypeName: string;
  resolutionWidth: number;
  resolutionHeight: number;
  active: boolean;
  serialNumber: string | null;
  model: string | null;
  installDate: string | null;
  warrantyUntil: string | null;
  playerIdentifier: string | null;
  routerIdentifier: string | null;
  simIdentifier: string | null;
  latitude: number | null;
  longitude: number | null;
  capex: DeviceCapex[];
};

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
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="resolutionWidth">Szélesség (px)</Label>
          <Input
            id="resolutionWidth"
            name="resolutionWidth"
            type="number"
            min={1}
            defaultValue={device?.resolutionWidth ?? 1920}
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
            defaultValue={device?.resolutionHeight ?? 1080}
            required
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="serialNumber">Sorozatszám</Label>
          <Input id="serialNumber" name="serialNumber" defaultValue={device?.serialNumber ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="model">Modell</Label>
          <Input id="model" name="model" defaultValue={device?.model ?? ""} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="installDateRaw">Telepítés dátuma</Label>
          <Input id="installDateRaw" name="installDateRaw" type="date" defaultValue={device?.installDate ?? ""} />
        </div>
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

function CapexForm({ deviceId, documents, onSubmit, pending }: {
  deviceId: string;
  documents: Option[];
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <input type="hidden" name="deviceId" value={deviceId} />
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`purchase-${deviceId}`}>Vételár (Ft)</Label>
          <Input id={`purchase-${deviceId}`} name="purchaseMajor" type="number" min={0} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`install-${deviceId}`}>Telepítés (Ft)</Label>
          <Input id={`install-${deviceId}`} name="installationMajor" type="number" min={0} defaultValue={0} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`cabling-${deviceId}`}>Kábelezés (Ft)</Label>
          <Input id={`cabling-${deviceId}`} name="cablingMajor" type="number" min={0} defaultValue={0} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`ancillary-${deviceId}`}>Egyéb (Ft)</Label>
          <Input id={`ancillary-${deviceId}`} name="ancillaryMajor" type="number" min={0} defaultValue={0} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`life-${deviceId}`}>Élettartam (hónap)</Label>
          <Input id={`life-${deviceId}`} name="usefulLifeMonths" type="number" min={1} defaultValue={36} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`date-${deviceId}`}>Vásárlás dátuma</Label>
          <Input id={`date-${deviceId}`} name="purchaseDate" type="date" required />
        </div>
      </div>
      {documents.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor={`doc-${deviceId}`}>Beszállítói számla (opcionális)</Label>
          <Select name="supplierDocumentId" items={Object.fromEntries(documents.map((d) => [d.id, d.name]))}>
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
        <Input id={`notes-${deviceId}`} name="notes" />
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
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createDeviceCapexAction(formData);
      if (result.ok) toast.success("Beruházási tétel rögzítve.");
      else toast.error(result.error);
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm">Beruházás ({device.capex.length})</Button>} />
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Beruházás (CAPEX) — {device.assetId}</DialogTitle>
        </DialogHeader>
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
                    <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleDelete(c.id)}>
                      {hu.common.delete}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <CapexForm deviceId={device.id} documents={documents} onSubmit={handleCreate} pending={pending} />
      </DialogContent>
    </Dialog>
  );
}

export function DevicesSection({
  devices,
  locations,
  deviceTypes,
  documents,
}: {
  devices: Device[];
  locations: (Option & { networkName: string })[];
  deviceTypes: Option[];
  documents: Option[];
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Device | null>(null);
  const [pending, startTransition] = useTransition();
  const [view, setView] = useState<"list" | "map">("list");

  const mappable = devices.filter(
    (d): d is Device & { latitude: number; longitude: number } => d.latitude !== null && d.longitude !== null,
  );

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

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Eszközök</CardTitle>
          {/* Master data and CAPEX live here; runtime state lives on /lejatszok.
              Cross-linked so neither view has to duplicate the other's fields. */}
          <p className="mt-1 text-xs text-muted-foreground">
            Törzsadat és beruházás. A futásidejű állapot (online/offline, futó lista, regisztráció) a{" "}
            <a className="underline" href="/lejatszok">
              Lejátszók
            </a>{" "}
            oldalon van.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border p-0.5">
            <Button
              variant={view === "list" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
            >
              <List className="size-4" />
              Lista
            </Button>
            <Button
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
            <DialogContent>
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
              <TableHead>Azonosító</TableHead>
              <TableHead>{hu.location.singular}</TableHead>
              <TableHead>{hu.network.singular}</TableHead>
              <TableHead>{hu.deviceType.singular}</TableHead>
              <TableHead>Felbontás</TableHead>
              <TableHead>{hu.common.status}</TableHead>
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
                <TableCell className="font-mono text-xs font-medium">{d.assetId}</TableCell>
                <TableCell>{d.locationName}</TableCell>
                <TableCell>{d.networkName}</TableCell>
                <TableCell>{d.deviceTypeName}</TableCell>
                <TableCell>
                  {d.resolutionWidth}×{d.resolutionHeight}
                </TableCell>
                <TableCell>
                  <Badge variant={d.active ? "default" : "outline"}>
                    {d.active ? hu.common.active : hu.common.inactive}
                  </Badge>
                </TableCell>
                <TableCell className="text-right space-x-2">
                  <CapexDialog device={d} documents={documents} />
                  <Button variant="outline" size="sm" onClick={() => setEditTarget(d)}>
                    {hu.common.edit}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleDelete(d.id)}>
                    {hu.common.delete}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
      </CardContent>

      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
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
    </Card>
  );
}
