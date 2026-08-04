"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { approveExtractionAction } from "@/server/extraction/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { hu } from "@/lib/hu";
import type { ExtractionResult } from "@/server/extraction/types";

type Option = { id: string; name: string };

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function bestMatch<T extends Option>(query: string, options: T[]): T | null {
  const nq = normalize(query);
  if (!nq) return null;
  let best: T | null = null;
  let bestScore = 0;
  for (const opt of options) {
    const no = normalize(opt.name);
    const score = no === nq ? 1 : no.includes(nq) || nq.includes(no) ? 0.7 : 0;
    if (score > bestScore) {
      bestScore = score;
      best = opt;
    }
  }
  return bestScore > 0 ? best : null;
}

function ConfidenceBadge({ confidence }: { confidence: number }) {
  const pct = Math.round(confidence * 100);
  const variant = confidence >= 0.75 ? "secondary" : confidence >= 0.4 ? "outline" : "destructive";
  return <Badge variant={variant}>{pct}%</Badge>;
}

function FieldHint({ quote }: { quote: string }) {
  return <p className="text-xs text-muted-foreground italic">„{quote}&rdquo;</p>;
}

export function ReviewDialog({
  document,
  result,
  clients,
  networks,
  onClose,
}: {
  document: { id: string; filename: string };
  result: ExtractionResult;
  clients: (Option & { taxId: string | null })[];
  networks: (Option & { slotCount: number })[];
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();

  const matchedClient = useMemo(() => bestMatch(result.clientName.value, clients), [result, clients]);
  const matchedNetwork = useMemo(() => bestMatch(result.networkName.value, networks), [result, networks]);

  const [networkId, setNetworkId] = useState(matchedNetwork?.id ?? networks[0]?.id ?? "");
  const [selectedSlots, setSelectedSlots] = useState<number[]>([]);

  const selectedNetwork = networks.find((n) => n.id === networkId);

  function toggleSlot(index: number, checked: boolean) {
    setSelectedSlots((prev) => (checked ? [...prev, index] : prev.filter((i) => i !== index)));
  }

  function handleSubmit(formData: FormData) {
    if (selectedSlots.length === 0) {
      toast.error("Válasszon legalább egy slotot.");
      return;
    }
    for (const slot of selectedSlots) {
      formData.append("slotIndices", String(slot));
    }
    startTransition(async () => {
      const res = await approveExtractionAction(formData);
      if (res.ok) {
        toast.success("Szerződés, foglalás és bevételi tétel létrehozva.");
        onClose();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Jóváhagyás — {document.filename}</DialogTitle>
        </DialogHeader>

        <form action={handleSubmit} className="space-y-5">
          <input type="hidden" name="documentId" value={document.id} />

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="clientId">{hu.client.singular}</Label>
              <ConfidenceBadge confidence={result.clientName.confidence} />
            </div>
            <FieldHint quote={result.clientName.quote} />
            <Select name="clientId" items={Object.fromEntries(clients.map((c) => [c.id, c.name]))} defaultValue={matchedClient?.id}>
              <SelectTrigger id="clientId" className="w-full">
                <SelectValue placeholder={`Kinyert érték: ${result.clientName.value}`} />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} {c.taxId ? `(${c.taxId})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!matchedClient && (
              <p className="text-xs text-amber-600">
                Nincs egyértelmű egyezés — ha az ügyfél még nem létezik, előbb hozza létre a Törzsadatok menüben.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="networkId">{hu.network.singular}</Label>
              <ConfidenceBadge confidence={result.networkName.confidence} />
            </div>
            <FieldHint quote={result.networkName.quote} />
            <Select
              name="networkId"
              items={Object.fromEntries(networks.map((n) => [n.id, n.name]))}
              value={networkId}
              onValueChange={(v) => v && setNetworkId(v)}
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
            <div className="flex items-center justify-between">
              <Label>Slotok (kinyert igény: {result.slotsRequested.value})</Label>
              <ConfidenceBadge confidence={result.slotsRequested.confidence} />
            </div>
            <div className="flex flex-wrap gap-3">
              {Array.from({ length: selectedNetwork?.slotCount ?? 0 }, (_, i) => (
                <label key={i} className="flex items-center gap-1.5 text-sm">
                  <Checkbox
                    checked={selectedSlots.includes(i)}
                    onCheckedChange={(checked) => toggleSlot(i, checked === true)}
                  />
                  {i + 1}. slot
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="startDate">{hu.common.from}</Label>
                <ConfidenceBadge confidence={result.startDate.confidence} />
              </div>
              <Input id="startDate" name="startDate" type="date" defaultValue={result.startDate.value} required />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="endDateInclusive">{hu.common.to}</Label>
                <ConfidenceBadge confidence={result.endDate.confidence} />
              </div>
              <Input
                id="endDateInclusive"
                name="endDateInclusive"
                type="date"
                defaultValue={result.endDate.value}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="mediaName">{hu.booking.mediaName}</Label>
              <ConfidenceBadge confidence={result.mediaName.confidence} />
            </div>
            <FieldHint quote={result.mediaName.quote} />
            <Input id="mediaName" name="mediaName" defaultValue={result.mediaName.value} required />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="netAmountMajor">Nettó díj (Ft)</Label>
                <ConfidenceBadge confidence={result.netAmountMajor.confidence} />
              </div>
              <Input
                id="netAmountMajor"
                name="netAmountMajor"
                type="number"
                min={0}
                defaultValue={result.netAmountMajor.value}
                required
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="vatRate">{hu.finance.vatRate} (%)</Label>
                <ConfidenceBadge confidence={result.vatRate.confidence} />
              </div>
              <Input id="vatRate" name="vatRate" type="number" min={0} max={100} defaultValue={result.vatRate.value} required />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="invoicingSchedule">Számlázási ütemezés</Label>
              <ConfidenceBadge confidence={result.invoicingSchedule.confidence} />
            </div>
            <Select
              name="invoicingSchedule"
              items={{ once: "Egyszeri", monthly: "Havi", quarterly: "Negyedéves", end_of_campaign: "Kampányvégi" }}
              defaultValue={result.invoicingSchedule.value}
            >
              <SelectTrigger id="invoicingSchedule" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="once">Egyszeri</SelectItem>
                <SelectItem value="monthly">Havi</SelectItem>
                <SelectItem value="quarterly">Negyedéves</SelectItem>
                <SelectItem value="end_of_campaign">Kampányvégi</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              Jóváhagyás és véglegesítés
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
