"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  createLandlordAction,
  updateLandlordAction,
  createFrameworkContractAction,
  updateFrameworkContractAction,
  deleteLandlordAction,
} from "@/server/contracts/actions";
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
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/dates";
import { toMajor } from "@/lib/money";
import { hu } from "@/lib/hu";

type FrameworkContract = {
  id: string;
  startDate: string;
  endDate: string | null;
  extensionNoticeLeadDays: number;
  extensionCutoffDate: string | null;
  defaultRentMinor: number | null;
  defaultPaymentTermDays: number;
  signedPdfPath: string | null;
  notes: string | null;
};

type Landlord = {
  id: string;
  name: string;
  taxId: string | null;
  address: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  locationCount: number;
  contract: FrameworkContract | null;
};

function LandlordForm({
  landlord,
  onSubmit,
  pending,
}: {
  landlord?: Landlord;
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="name">{hu.common.name}</Label>
        <Input id="name" name="name" defaultValue={landlord?.name} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="taxId">{hu.client.taxId}</Label>
        <Input id="taxId" name="taxId" defaultValue={landlord?.taxId ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="address">{hu.location.address}</Label>
        <Input id="address" name="address" defaultValue={landlord?.address ?? ""} />
      </div>
      <div className="grid grid-cols-3 gap-4">
        <div className="space-y-2">
          <Label htmlFor="contactName">{hu.client.contactName}</Label>
          <Input id="contactName" name="contactName" defaultValue={landlord?.contactName ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="contactEmail">E-mail</Label>
          <Input id="contactEmail" name="contactEmail" type="email" defaultValue={landlord?.contactEmail ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="contactPhone">Telefon</Label>
          <Input id="contactPhone" name="contactPhone" defaultValue={landlord?.contactPhone ?? ""} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="notes">{hu.common.notes}</Label>
        <Input id="notes" name="notes" defaultValue={landlord?.notes ?? ""} />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

function FrameworkContractForm({
  landlordId,
  contract,
  onSubmit,
  pending,
}: {
  landlordId: string;
  contract?: FrameworkContract;
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  return (
    <form action={onSubmit} className="space-y-4">
      <input type="hidden" name="landlordId" value={landlordId} />
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="startDate">Kezdete</Label>
          <Input id="startDate" name="startDate" type="date" defaultValue={contract?.startDate} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="endDateRaw">Vége (opcionális)</Label>
          <Input id="endDateRaw" name="endDateRaw" type="date" defaultValue={contract?.endDate ?? ""} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="extensionCutoffDateRaw">Hosszabbítási határidő</Label>
          <Input
            id="extensionCutoffDateRaw"
            name="extensionCutoffDateRaw"
            type="date"
            defaultValue={contract?.extensionCutoffDate ?? ""}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="extensionNoticeLeadDays">Figyelmeztetés kezdete (nap előtte)</Label>
          <Input
            id="extensionNoticeLeadDays"
            name="extensionNoticeLeadDays"
            type="number"
            min={0}
            defaultValue={contract?.extensionNoticeLeadDays ?? 180}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="defaultRentMajorRaw">Alapértelmezett bérleti díj (Ft/hó)</Label>
          <Input
            id="defaultRentMajorRaw"
            name="defaultRentMajorRaw"
            type="number"
            min={0}
            defaultValue={contract?.defaultRentMinor != null ? toMajor(contract.defaultRentMinor) : undefined}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="defaultPaymentTermDays">Fizetési határidő (nap)</Label>
          <Input
            id="defaultPaymentTermDays"
            name="defaultPaymentTermDays"
            type="number"
            min={0}
            defaultValue={contract?.defaultPaymentTermDays ?? 15}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="notes">{hu.common.notes}</Label>
        <Input id="notes" name="notes" defaultValue={contract?.notes ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="file">Aláírt keretszerződés (PDF)</Label>
        <Input id="file" name="file" type="file" accept="application/pdf" />
        {contract?.signedPdfPath && (
          <p className="text-xs text-muted-foreground">Már van feltöltött PDF — új fájl választása lecseréli.</p>
        )}
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function LandlordsSection({ landlords }: { landlords: Landlord[] }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Landlord | null>(null);
  const [contractTarget, setContractTarget] = useState<{ landlord: Landlord; contract?: FrameworkContract } | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createLandlordAction(formData);
      if (result.ok) {
        toast.success("Bérbeadó létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleUpdate(id: string, formData: FormData) {
    startTransition(async () => {
      const result = await updateLandlordAction(id, formData);
      if (result.ok) {
        toast.success("Bérbeadó frissítve.");
        setEditTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleContractSubmit(landlordId: string, contract: FrameworkContract | undefined, formData: FormData) {
    startTransition(async () => {
      const result = contract
        ? await updateFrameworkContractAction(contract.id, formData)
        : await createFrameworkContractAction(formData);
      if (result.ok) {
        toast.success("Keretszerződés mentve.");
        setContractTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Bérbeadók</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új bérbeadó</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Új bérbeadó</DialogTitle>
            </DialogHeader>
            <LandlordForm onSubmit={handleCreate} pending={pending} />
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>{hu.client.taxId}</TableHead>
              <TableHead>Helyszínek</TableHead>
              <TableHead>Keretszerződés</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {landlords.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">
                  {hu.common.noData}
                </TableCell>
              </TableRow>
            )}
            {landlords.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="font-medium">{l.name}</TableCell>
                <TableCell>{l.taxId ?? "—"}</TableCell>
                <TableCell>{l.locationCount}</TableCell>
                <TableCell>
                  {l.contract ? (
                    <Badge
                      variant="outline"
                      className="cursor-pointer"
                      onClick={() => setContractTarget({ landlord: l, contract: l.contract! })}
                    >
                      {formatDate(l.contract.startDate)}
                      {l.contract.extensionCutoffDate ? ` – hossz.hat.: ${formatDate(l.contract.extensionCutoffDate)}` : ""}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right space-x-2">
                  {!l.contract && (
                    <Button variant="outline" size="sm" onClick={() => setContractTarget({ landlord: l })}>
                      + Keretszerződés
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => setEditTarget(l)}>
                    {hu.common.edit}
                  </Button>
                  <DeleteButton
                    title={`${l.name} bérbeadó`}
                    description="Csak akkor törölhető, ha nincs hozzá keretszerződés vagy kifizetési kör."
                    onDelete={() => deleteLandlordAction(l.id)}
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
            <DialogTitle>Bérbeadó szerkesztése — {editTarget?.name}</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <LandlordForm landlord={editTarget} onSubmit={(fd) => handleUpdate(editTarget.id, fd)} pending={pending} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={contractTarget !== null} onOpenChange={(open) => !open && setContractTarget(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {contractTarget?.contract ? "Keretszerződés szerkesztése" : "Új keretszerződés"} —{" "}
              {contractTarget?.landlord.name}
            </DialogTitle>
          </DialogHeader>
          {contractTarget && (
            <FrameworkContractForm
              landlordId={contractTarget.landlord.id}
              contract={contractTarget.contract}
              onSubmit={(fd) => handleContractSubmit(contractTarget.landlord.id, contractTarget.contract, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
