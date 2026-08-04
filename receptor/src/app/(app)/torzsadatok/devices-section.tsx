"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createDeviceAction, updateDeviceAction, deleteDeviceAction } from "@/server/masterdata/actions";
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
import { hu } from "@/lib/hu";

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
};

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

export function DevicesSection({
  devices,
  locations,
  deviceTypes,
}: {
  devices: Device[];
  locations: (Option & { networkName: string })[];
  deviceTypes: Option[];
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Device | null>(null);
  const [pending, startTransition] = useTransition();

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
        <CardTitle>Eszközök</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új eszköz</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Új eszköz</DialogTitle>
            </DialogHeader>
            <DeviceForm locations={locations} deviceTypes={deviceTypes} onSubmit={handleCreate} pending={pending} />
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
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
