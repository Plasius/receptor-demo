"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createNetworkAction, updateNetworkAction, deleteNetworkAction } from "@/server/masterdata/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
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
import type { NetworkSummary } from "@/server/masterdata/queries";
import { hu } from "@/lib/hu";

function NetworkForm({
  network,
  onSubmit,
  pending,
}: {
  network?: NetworkSummary;
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="name">Név</Label>
        <Input id="name" name="name" defaultValue={network?.name} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="description">Leírás</Label>
        <Input id="description" name="description" defaultValue={network?.description ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="slotCount">Slotok száma</Label>
          <Input
            id="slotCount"
            name="slotCount"
            type="number"
            min={1}
            max={64}
            defaultValue={network?.slotCount ?? 6}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="slotDurationSec">Slot hossza (mp)</Label>
          <Input
            id="slotDurationSec"
            name="slotDurationSec"
            type="number"
            min={1}
            defaultValue={network?.slotDurationSec ?? 10}
            required
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Switch id="active" name="active" defaultChecked={network?.active ?? true} value="true" />
        <Label htmlFor="active">Aktív</Label>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          Mentés
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NetworksSection({ networks }: { networks: NetworkSummary[] }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<NetworkSummary | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createNetworkAction(formData);
      if (result.ok) {
        toast.success("Hálózat létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleUpdate(id: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateNetworkAction(id, formData);
      if (result.ok) {
        toast.success("Hálózat frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{hu.network.plural}</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új hálózat</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Új hálózat</DialogTitle>
            </DialogHeader>
            <NetworkForm onSubmit={handleCreate} pending={pending} />
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Név</TableHead>
              <TableHead>Slotok</TableHead>
              <TableHead>Helyszínek</TableHead>
              <TableHead>Eszközök</TableHead>
              <TableHead>Státusz</TableHead>
              <TableHead className="text-right">Műveletek</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {networks.map((n) => (
              <TableRow key={n.id}>
                <TableCell className="font-medium">{n.name}</TableCell>
                <TableCell>
                  {n.slotCount} × {n.slotDurationSec} mp
                </TableCell>
                <TableCell>{n.locationCount}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {n.deviceTotals.length === 0 && <span className="text-muted-foreground">—</span>}
                    {n.deviceTotals.map((d) => (
                      <Badge key={d.deviceTypeName} variant="secondary">
                        {d.deviceTypeName}: {d.quantity}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={n.active ? "default" : "outline"}>
                    {n.active ? "Aktív" : "Inaktív"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={() => setEditTarget(n)}>
                    Szerkesztés
                  </Button>
                  <DeleteButton
                    title={`${n.name} hálózat`}
                    description="Csak akkor törölhető, ha nincs alatta helyszín, foglalás, költség vagy lejátszási adat."
                    onDelete={() => deleteNetworkAction(n.id)}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hálózat szerkesztése — {editTarget?.name}</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <NetworkForm
              network={editTarget}
              onSubmit={(fd) => handleUpdate(editTarget.id, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
