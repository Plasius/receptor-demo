"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createLocationAction, updateLocationAction } from "@/server/masterdata/actions";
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

export function LocationsSection({
  locations,
  networks,
}: {
  locations: Location[];
  networks: { id: string; name: string }[];
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Location | null>(null);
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
        <p className="mb-3 text-xs text-muted-foreground">
          Az egyedi eszközök (azonosító, felbontás) az Eszközök fülön kezelhetők.
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>{hu.network.singular}</TableHead>
              <TableHead>{hu.location.city}</TableHead>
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
                  <Badge variant={loc.active ? "default" : "outline"}>
                    {loc.active ? hu.common.active : hu.common.inactive}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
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
    </Card>
  );
}
