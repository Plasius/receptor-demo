"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createClientAction, updateClientAction, deleteClientAction } from "@/server/masterdata/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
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
import { hu } from "@/lib/hu";

type Client = {
  id: string;
  name: string;
  taxId: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  billingName: string | null;
  billingAddress: string | null;
  isAgency: boolean;
};

function ClientForm({
  client,
  onSubmit,
  pending,
}: {
  client?: Client;
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="name">{hu.common.name}</Label>
        <Input id="name" name="name" defaultValue={client?.name} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="taxId">{hu.client.taxId}</Label>
        <Input id="taxId" name="taxId" defaultValue={client?.taxId ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="contactName">{hu.client.contactName}</Label>
        <Input id="contactName" name="contactName" defaultValue={client?.contactName ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="email">{hu.auth.email}</Label>
        <Input id="email" name="email" type="email" defaultValue={client?.email ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="phone">Telefon</Label>
        <Input id="phone" name="phone" defaultValue={client?.phone ?? ""} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="address">Cím</Label>
        <Input id="address" name="address" defaultValue={client?.address ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="billingName">Számlázási név</Label>
        <Input id="billingName" name="billingName" defaultValue={client?.billingName ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="billingAddress">Számlázási cím</Label>
        <Input id="billingAddress" name="billingAddress" defaultValue={client?.billingAddress ?? ""} />
      </div>
      <div className="flex items-start gap-2 sm:col-span-2">
        <Checkbox id="isAgency" name="isAgency" defaultChecked={client?.isAgency ?? false} value="true" />
        <div className="space-y-0.5">
          <Label htmlFor="isAgency">Ügynökség</Label>
          <p className="text-xs text-muted-foreground">
            Kampányaihoz ügynökségi megbízási díj adható meg, és nincs szerződés-lépés: a megrendelő elég.
          </p>
        </div>
      </div>
      <DialogFooter className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ClientsSection({ clients }: { clients: Client[] }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Client | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createClientAction(formData);
      if (result.ok) {
        toast.success("Ügyfél létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleUpdate(id: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateClientAction(id, formData);
      if (result.ok) {
        toast.success("Ügyfél frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{hu.client.plural}</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új ügyfél</Button>} />
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Új ügyfél</DialogTitle>
            </DialogHeader>
            <ClientForm onSubmit={handleCreate} pending={pending} />
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>Ügynökség</TableHead>
              <TableHead>{hu.client.taxId}</TableHead>
              <TableHead>{hu.client.contactName}</TableHead>
              <TableHead>{hu.auth.email}</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {clients.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell>{c.isAgency ? <Badge variant="secondary">Ügynökség</Badge> : "—"}</TableCell>
                <TableCell>{c.taxId ?? "—"}</TableCell>
                <TableCell>{c.contactName ?? "—"}</TableCell>
                <TableCell>{c.email ?? "—"}</TableCell>
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={() => setEditTarget(c)}>
                    {hu.common.edit}
                  </Button>
                  <DeleteButton
                    title={`${c.name} ügyfél`}
                    description="Csak akkor törölhető, ha nincs hozzá kampány vagy számla."
                    onDelete={() => deleteClientAction(c.id)}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Ügyfél szerkesztése — {editTarget?.name}</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <ClientForm
              client={editTarget}
              onSubmit={(fd) => handleUpdate(editTarget.id, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
