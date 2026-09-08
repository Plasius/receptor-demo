"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createDeviceTypeAction, updateDeviceTypeAction, deleteDeviceTypeAction } from "@/server/masterdata/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

type DeviceType = {
  id: string;
  name: string;
  description: string | null;
  allowedFormats: string;
  maxDurationSec: number | null;
};

function DeviceTypeForm({
  deviceType,
  onSubmit,
  pending,
}: {
  deviceType?: DeviceType;
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="name">{hu.common.name}</Label>
        <Input id="name" name="name" defaultValue={deviceType?.name} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="description">{hu.common.description}</Label>
        <Input id="description" name="description" defaultValue={deviceType?.description ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="allowedFormats">Engedélyezett formátumok (vesszővel)</Label>
        <Input id="allowedFormats" name="allowedFormats" defaultValue={deviceType?.allowedFormats ?? "mp4"} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="maxDurationSecRaw">Max. hossz (mp, opcionális)</Label>
        <Input
          id="maxDurationSecRaw"
          name="maxDurationSecRaw"
          type="number"
          min={1}
          defaultValue={deviceType?.maxDurationSec ?? undefined}
        />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {deviceType ? hu.common.save : hu.common.create}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DeviceTypesSection({ deviceTypes }: { deviceTypes: DeviceType[] }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<DeviceType | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createDeviceTypeAction(formData);
      if (result.ok) {
        toast.success("Eszköztípus létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleUpdate(id: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateDeviceTypeAction(id, formData);
      if (result.ok) {
        toast.success("Eszköztípus frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{hu.deviceType.plural}</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új eszköztípus</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Új eszköztípus</DialogTitle>
            </DialogHeader>
            <DeviceTypeForm onSubmit={handleCreate} pending={pending} />
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>{hu.common.description}</TableHead>
              <TableHead>Formátumok</TableHead>
              <TableHead>Max. hossz</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {deviceTypes.map((dt) => (
              <TableRow key={dt.id}>
                <TableCell className="font-medium">{dt.name}</TableCell>
                <TableCell>{dt.description ?? "—"}</TableCell>
                <TableCell className="font-mono text-xs">{dt.allowedFormats}</TableCell>
                <TableCell>{dt.maxDurationSec ? `${dt.maxDurationSec} mp` : "—"}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => setEditTarget(dt)}>
                      {hu.common.edit}
                    </Button>
                    <DeleteButton
                      title={`${dt.name} eszköztípus`}
                      description="Csak akkor törölhető, ha nincs ilyen típusú eszköz."
                      onDelete={() => deleteDeviceTypeAction(dt.id)}
                    />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eszköztípus szerkesztése — {editTarget?.name}</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <DeviceTypeForm
              deviceType={editTarget}
              onSubmit={(fd) => handleUpdate(editTarget.id, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
