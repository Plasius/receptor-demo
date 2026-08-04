"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  createLocationAction,
  updateLocationAction,
  setLocationDeviceCountAction,
} from "@/server/masterdata/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import { Badge } from "@/components/ui/badge";
import { hu } from "@/lib/hu";

type Location = {
  id: string;
  name: string;
  city: string | null;
  address: string | null;
  note: string | null;
  active: boolean;
  networkId: string;
  networkName: string;
  deviceCounts: { deviceTypeId: string; deviceTypeName: string; quantity: number }[];
};

function LocationForm({
  location,
  networks,
  onSubmit,
  pending,
}: {
  location?: Location;
  networks: { id: string; name: string }[];
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="networkId">{hu.network.singular}</Label>
        <Select
          name="networkId"
          items={Object.fromEntries(networks.map((n) => [n.id, n.name]))}
          defaultValue={location?.networkId ?? networks[0]?.id}
        >
          <SelectTrigger id="networkId" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {networks.map((n) => (
              <SelectItem key={n.id} value={n.id}>
                {n.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="name">{hu.common.name}</Label>
        <Input id="name" name="name" defaultValue={location?.name} required />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="city">{hu.location.city}</Label>
          <Input id="city" name="city" defaultValue={location?.city ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="address">{hu.location.address}</Label>
          <Input id="address" name="address" defaultValue={location?.address ?? ""} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="note">{hu.common.notes}</Label>
        <Input id="note" name="note" defaultValue={location?.note ?? ""} />
      </div>
      <div className="flex items-center gap-2">
        <Switch id="active" name="active" defaultChecked={location?.active ?? true} value="true" />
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

function DeviceCountsEditor({
  location,
  deviceTypes,
}: {
  location: Location;
  deviceTypes: { id: string; name: string }[];
}) {
  const [pending, startTransition] = useTransition();
  const counts = new Map(location.deviceCounts.map((dc) => [dc.deviceTypeId, dc.quantity]));

  function handleChange(deviceTypeId: string, quantity: number) {
    startTransition(async () => {
      const result = await setLocationDeviceCountAction(location.id, deviceTypeId, quantity);
      if (!result.ok) toast.error(result.error);
    });
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {deviceTypes.map((dt) => (
        <div key={dt.id} className="space-y-1">
          <Label htmlFor={`dc-${location.id}-${dt.id}`} className="text-xs text-muted-foreground">
            {dt.name}
          </Label>
          <Input
            id={`dc-${location.id}-${dt.id}`}
            type="number"
            min={0}
            defaultValue={counts.get(dt.id) ?? 0}
            disabled={pending}
            onBlur={(e) => handleChange(dt.id, Math.max(0, Number(e.target.value) || 0))}
          />
        </div>
      ))}
    </div>
  );
}

export function LocationsSection({
  locations,
  networks,
  deviceTypes,
}: {
  locations: Location[];
  networks: { id: string; name: string }[];
  deviceTypes: { id: string; name: string }[];
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Location | null>(null);
  const [devicesTarget, setDevicesTarget] = useState<Location | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createLocationAction(formData);
      if (result.ok) {
        toast.success("Helyszín létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleUpdate(id: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateLocationAction(id, formData);
      if (result.ok) {
        toast.success("Helyszín frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{hu.location.plural}</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új helyszín</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Új helyszín</DialogTitle>
            </DialogHeader>
            <LocationForm networks={networks} onSubmit={handleCreate} pending={pending} />
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>{hu.network.singular}</TableHead>
              <TableHead>{hu.location.city}</TableHead>
              <TableHead>Eszközök</TableHead>
              <TableHead>{hu.common.status}</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {locations.map((loc) => (
              <TableRow key={loc.id}>
                <TableCell className="font-medium">{loc.name}</TableCell>
                <TableCell>{loc.networkName}</TableCell>
                <TableCell>{loc.city ?? "—"}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {loc.deviceCounts.filter((d) => d.quantity > 0).length === 0 && (
                      <span className="text-muted-foreground">—</span>
                    )}
                    {loc.deviceCounts
                      .filter((d) => d.quantity > 0)
                      .map((d) => (
                        <Badge key={d.deviceTypeId} variant="secondary">
                          {d.deviceTypeName}: {d.quantity}
                        </Badge>
                      ))}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={loc.active ? "default" : "outline"}>
                    {loc.active ? hu.common.active : hu.common.inactive}
                  </Badge>
                </TableCell>
                <TableCell className="text-right space-x-2">
                  <Button variant="outline" size="sm" onClick={() => setDevicesTarget(loc)}>
                    Eszközök
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditTarget(loc)}>
                    {hu.common.edit}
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
            <DialogTitle>Helyszín szerkesztése — {editTarget?.name}</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <LocationForm
              location={editTarget}
              networks={networks}
              onSubmit={(fd) => handleUpdate(editTarget.id, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={devicesTarget !== null} onOpenChange={(open) => !open && setDevicesTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eszköz-darabszámok — {devicesTarget?.name}</DialogTitle>
          </DialogHeader>
          {devicesTarget && <DeviceCountsEditor location={devicesTarget} deviceTypes={deviceTypes} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
