"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createLocationAction, updateLocationAction, deleteLocationAction } from "@/server/masterdata/actions";
import {
  createLocationAgreementAction,
  updateLocationAgreementAction,
  activateLocationAction,
  suspendLocationAction,
  closeLocationAction,
  openAlternativeSiteClaimAction,
  waiveAlternativeSiteClaimAction,
} from "@/server/contracts/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { formatMoney } from "@/lib/money";
import { toMajor } from "@/lib/money";
import { hu } from "@/lib/hu";

type Agreement = {
  id: string;
  frameworkContractId: string;
  landlordName: string;
  rentMinor: number | null;
  paymentMethod: string | null;
  dueDayOfMonth: number;
  placementDetails: string | null;
  handoverConditions: string | null;
  landlordMaintenanceDuties: string | null;
  signedPdfPath: string | null;
  validFrom: string;
  validTo: string | null;
} | null;

type Location = {
  id: string;
  name: string;
  city: string | null;
  address: string | null;
  note: string | null;
  depositPaidMinor: number | null;
  status: string;
  alternativeSiteClaimStatus: string;
  networkId: string;
  networkName: string;
  agreement: Agreement;
};

const STATUS_LABEL: Record<string, string> = {
  planned: "Tervezett",
  active: "Aktív",
  suspended: "Felfüggesztve",
  closed: "Lezárva",
};
const STATUS_VARIANT: Record<string, "default" | "outline" | "secondary" | "destructive"> = {
  planned: "outline",
  active: "default",
  suspended: "secondary",
  closed: "destructive",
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
      <div className="space-y-2">
        <Label htmlFor="depositPaidMajor">Befizetett kaució (Ft)</Label>
        <Input
          id="depositPaidMajor"
          name="depositPaidMajor"
          type="number"
          min={0}
          defaultValue={location?.depositPaidMinor != null ? toMajor(location.depositPaidMinor) : undefined}
        />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

function AgreementForm({
  location,
  frameworkContracts,
  onSubmit,
  pending,
}: {
  location: Location;
  frameworkContracts: { id: string; label: string }[];
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  const a = location.agreement;
  return (
    <form action={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="frameworkContractId">Keretszerződés (bérbeadó)</Label>
        <Select
          name="frameworkContractId"
          items={Object.fromEntries(frameworkContracts.map((c) => [c.id, c.label]))}
          defaultValue={a?.frameworkContractId ?? frameworkContracts[0]?.id}
        >
          <SelectTrigger id="frameworkContractId" className="w-full">
            <SelectValue placeholder="Válasszon keretszerződést" />
          </SelectTrigger>
          <SelectContent>
            {frameworkContracts.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {frameworkContracts.length === 0 && (
          <p className="text-xs text-amber-600">
            Nincs még keretszerződés — előbb hozzon létre egyet a Bérbeadók fülön.
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="rentMajorRaw">Bérleti díj (Ft/hó)</Label>
          <Input
            id="rentMajorRaw"
            name="rentMajorRaw"
            type="number"
            min={0}
            defaultValue={a?.rentMinor != null ? toMajor(a.rentMinor) : undefined}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="dueDayOfMonth">Fizetési határnap (nap)</Label>
          <Input id="dueDayOfMonth" name="dueDayOfMonth" type="number" min={1} max={28} defaultValue={a?.dueDayOfMonth ?? 1} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="paymentMethod">Fizetési mód</Label>
        <Input id="paymentMethod" name="paymentMethod" defaultValue={a?.paymentMethod ?? ""} placeholder="pl. átutalás" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="placementDetails">Elhelyezési részletek</Label>
        <Input id="placementDetails" name="placementDetails" defaultValue={a?.placementDetails ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="handoverConditions">Átadási feltételek</Label>
        <Input id="handoverConditions" name="handoverConditions" defaultValue={a?.handoverConditions ?? ""} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="landlordMaintenanceDuties">Bérbeadói karbantartási/hibaelhárítási kötelezettség</Label>
        <Input
          id="landlordMaintenanceDuties"
          name="landlordMaintenanceDuties"
          defaultValue={a?.landlordMaintenanceDuties ?? ""}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="validFrom">Érvényes ettől</Label>
          <Input id="validFrom" name="validFrom" type="date" defaultValue={a?.validFrom} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="validToRaw">Érvényes eddig (opcionális)</Label>
          <Input id="validToRaw" name="validToRaw" type="date" defaultValue={a?.validTo ?? ""} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="file">Aláírt szerződés (PDF)</Label>
        <Input id="file" name="file" type="file" accept="application/pdf" />
        {a?.signedPdfPath && <p className="text-xs text-muted-foreground">Már van feltöltött PDF — új fájl választása lecseréli.</p>}
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending || frameworkContracts.length === 0}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

function LifecycleDialog({
  location,
  onClose,
}: {
  location: Location;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState("");
  const [claimNotes, setClaimNotes] = useState("");

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, successMsg: string) {
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(successMsg);
        onClose();
      } else {
        toast.error(res.error ?? "Ismeretlen hiba.");
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Életciklus — {location.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Jelenlegi státusz: <Badge variant={STATUS_VARIANT[location.status]}>{STATUS_LABEL[location.status]}</Badge>
          </p>

          {location.status !== "active" && (
            <Button
              disabled={pending}
              onClick={() => run(() => activateLocationAction(location.id), "Helyszín aktiválva.")}
            >
              Aktiválás
            </Button>
          )}

          {location.status === "active" && (
            <div className="space-y-2 rounded-md border p-3">
              <Label htmlFor="suspendReason">Felfüggesztés indoklása</Label>
              <Input id="suspendReason" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => run(() => suspendLocationAction(location.id, reason), "Helyszín felfüggesztve.")}
              >
                Felfüggesztés
              </Button>
            </div>
          )}

          {location.status !== "closed" && (
            <div className="space-y-2 rounded-md border p-3">
              <Label className="text-xs text-muted-foreground">Pótlólagos helyszín igény</Label>
              <p className="text-sm">
                Státusz:{" "}
                <Badge variant="outline">
                  {location.alternativeSiteClaimStatus === "none"
                    ? "Nincs"
                    : location.alternativeSiteClaimStatus === "opened"
                      ? "Nyitva"
                      : "Lemondva"}
                </Badge>
              </p>
              {location.alternativeSiteClaimStatus === "none" && (
                <>
                  <Input
                    placeholder="Megjegyzés (opcionális)"
                    value={claimNotes}
                    onChange={(e) => setClaimNotes(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => run(() => openAlternativeSiteClaimAction(location.id, claimNotes), "Igény nyitva.")}
                    >
                      Igény nyitása
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending}
                      onClick={() => run(() => waiveAlternativeSiteClaimAction(location.id, claimNotes), "Igény lemondva.")}
                    >
                      Lemondás
                    </Button>
                  </div>
                </>
              )}
              {location.alternativeSiteClaimStatus !== "none" && (
                <Input placeholder="Lezárás indoklása" value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
              {location.alternativeSiteClaimStatus !== "none" && (
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={pending}
                  onClick={() => run(() => closeLocationAction(location.id, reason), "Helyszín lezárva.")}
                >
                  Lezárás
                </Button>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function LocationsSection({
  locations,
  networks,
  frameworkContracts,
}: {
  locations: Location[];
  networks: { id: string; name: string }[];
  frameworkContracts: { id: string; label: string }[];
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Location | null>(null);
  const [agreementTarget, setAgreementTarget] = useState<Location | null>(null);
  const [lifecycleTarget, setLifecycleTarget] = useState<Location | null>(null);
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

  function handleAgreementSubmit(location: Location, formData: FormData) {
    startTransition(async () => {
      formData.set("locationId", location.id);
      const result = location.agreement
        ? await updateLocationAgreementAction(location.agreement.id, formData)
        : await createLocationAgreementAction(formData);
      if (result.ok) {
        toast.success("Szerződés mentve.");
        setAgreementTarget(null);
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
          Az egyedi eszközök (azonosító, felbontás) az Eszközök fülön kezelhetők. Új helyszín
          &bdquo;tervezett&rdquo; státusszal jön létre — aktiváláshoz teljes egyedi szerződés (bérleti díj,
          fizetési mód, elhelyezés, átadás, bérbeadói kötelezettség, aláírt PDF) szükséges.
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>{hu.network.singular}</TableHead>
              <TableHead>{hu.location.city}</TableHead>
              <TableHead>Bérbeadó</TableHead>
              <TableHead>Bérleti díj</TableHead>
              <TableHead>Kaució</TableHead>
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
                <TableCell>{loc.agreement?.landlordName ?? "—"}</TableCell>
                <TableCell>{loc.agreement?.rentMinor != null ? formatMoney(loc.agreement.rentMinor) : "—"}</TableCell>
                <TableCell>{loc.depositPaidMinor != null ? formatMoney(loc.depositPaidMinor) : "—"}</TableCell>
                <TableCell>
                  <Badge variant={STATUS_VARIANT[loc.status]}>{STATUS_LABEL[loc.status]}</Badge>
                </TableCell>
                <TableCell className="text-right space-x-2">
                  <Button variant="outline" size="sm" onClick={() => setAgreementTarget(loc)}>
                    Szerződés
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setLifecycleTarget(loc)}>
                    Életciklus
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditTarget(loc)}>
                    {hu.common.edit}
                  </Button>
                  <DeleteButton
                    title={`${loc.name} helyszín`}
                    description="Csak akkor törölhető, ha nincs rajta eszköz, megállapodás vagy pénzügyi tétel."
                    onDelete={() => deleteLocationAction(loc.id)}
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

      <Dialog open={agreementTarget !== null} onOpenChange={(open) => !open && setAgreementTarget(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Egyedi szerződés — {agreementTarget?.name}</DialogTitle>
          </DialogHeader>
          {agreementTarget && (
            <AgreementForm
              location={agreementTarget}
              frameworkContracts={frameworkContracts}
              onSubmit={(fd) => handleAgreementSubmit(agreementTarget, fd)}
              pending={pending}
            />
          )}
        </DialogContent>
      </Dialog>

      {lifecycleTarget && <LifecycleDialog location={lifecycleTarget} onClose={() => setLifecycleTarget(null)} />}
    </Card>
  );
}
