"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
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
type NetworkOption = Option & { slotCount: number };

const NEW_CLIENT_SENTINEL = "__new__";

let localIdCounter = 0;
function localId(): string {
  localIdCounter += 1;
  return `segment-${localIdCounter}`;
}

type Segment = {
  localId: string;
  networkId: string;
  slotIndices: number[];
  startDate: string;
  endDateInclusive: string;
  priceMajor: number;
};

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

function SegmentEditor({
  segment,
  networks,
  onChange,
  onRemove,
  removable,
}: {
  segment: Segment;
  networks: NetworkOption[];
  onChange: (next: Segment) => void;
  onRemove: () => void;
  removable: boolean;
}) {
  const selectedNetwork = networks.find((n) => n.id === segment.networkId);

  function toggleSlot(index: number, checked: boolean) {
    onChange({
      ...segment,
      slotIndices: checked ? [...segment.slotIndices, index] : segment.slotIndices.filter((i) => i !== index),
    });
  }

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex items-center justify-between">
        <Label>{hu.network.singular}</Label>
        {removable && (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            <Trash2 className="size-4" />
          </Button>
        )}
      </div>
      <Select
        items={Object.fromEntries(networks.map((n) => [n.id, n.name]))}
        value={segment.networkId}
        onValueChange={(v) => v && onChange({ ...segment, networkId: v, slotIndices: [] })}
      >
        <SelectTrigger className="w-full">
          <SelectValue placeholder="Válasszon hálózatot" />
        </SelectTrigger>
        <SelectContent>
          {networks.map((n) => (
            <SelectItem key={n.id} value={n.id}>
              {n.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">Slotok</Label>
        <div className="flex flex-wrap gap-3">
          {Array.from({ length: selectedNetwork?.slotCount ?? 0 }, (_, i) => (
            <label key={i} className="flex items-center gap-1.5 text-sm">
              <Checkbox
                checked={segment.slotIndices.includes(i)}
                onCheckedChange={(checked) => toggleSlot(i, checked === true)}
              />
              {i + 1}. slot
            </label>
          ))}
          {!selectedNetwork && <p className="text-xs text-muted-foreground">Előbb válasszon hálózatot.</p>}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">{hu.common.from}</Label>
          <Input
            type="date"
            value={segment.startDate}
            onChange={(e) => onChange({ ...segment, startDate: e.target.value })}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">{hu.common.to}</Label>
          <Input
            type="date"
            value={segment.endDateInclusive}
            onChange={(e) => onChange({ ...segment, endDateInclusive: e.target.value })}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Havi díj (Ft)</Label>
          <Input
            type="number"
            min={0}
            value={segment.priceMajor}
            onChange={(e) => onChange({ ...segment, priceMajor: Number(e.target.value) })}
            required
          />
        </div>
      </div>
    </div>
  );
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
  networks: NetworkOption[];
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();

  const matchedClient = useMemo(() => bestMatch(result.clientName.value, clients), [result, clients]);
  const matchedNetwork = useMemo(() => bestMatch(result.networkName.value, networks), [result, networks]);

  const [clientId, setClientId] = useState(matchedClient?.id ?? NEW_CLIENT_SENTINEL);
  const [clientName, setClientName] = useState(result.clientName.value);
  const [clientTaxId, setClientTaxId] = useState(result.clientTaxId.value ?? "");
  const [title, setTitle] = useState(result.mediaName.value);
  const [status, setStatus] = useState<string>("order_pending_send");
  const [segments, setSegments] = useState<Segment[]>([
    {
      localId: localId(),
      networkId: matchedNetwork?.id ?? networks[0]?.id ?? "",
      slotIndices: [],
      startDate: result.startDate.value,
      endDateInclusive: result.endDate.value,
      priceMajor: result.netAmountMajor.value,
    },
  ]);

  function updateSegment(index: number, next: Segment) {
    setSegments((prev) => prev.map((s, i) => (i === index ? next : s)));
  }

  function addSegment() {
    setSegments((prev) => [
      ...prev,
      {
        localId: localId(),
        networkId: networks[0]?.id ?? "",
        slotIndices: [],
        startDate: result.startDate.value,
        endDateInclusive: result.endDate.value,
        priceMajor: 0,
      },
    ]);
  }

  function removeSegment(index: number) {
    setSegments((prev) => prev.filter((_, i) => i !== index));
  }

  function handleSubmit(formData: FormData) {
    if (segments.some((s) => s.slotIndices.length === 0)) {
      toast.error("Minden hálózat-szegmenshez válasszon legalább egy slotot.");
      return;
    }
    if (clientId === NEW_CLIENT_SENTINEL && !clientName.trim()) {
      toast.error("Adjon meg ügyfélnevet az új ügyfélhez.");
      return;
    }
    formData.set(
      "segmentsJson",
      JSON.stringify(
        segments.map((s) => ({
          networkId: s.networkId,
          slotIndices: s.slotIndices,
          startDate: s.startDate,
          endDateInclusive: s.endDateInclusive,
          priceMajor: s.priceMajor,
        })),
      ),
    );
    startTransition(async () => {
      const res = await approveExtractionAction(formData);
      if (res.ok) {
        toast.success("Kampány és foglalás(ok) létrehozva.");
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
          <DialogTitle>Kampányfelvétel jóváhagyása — {document.filename}</DialogTitle>
        </DialogHeader>

        <form action={handleSubmit} className="space-y-5">
          <input type="hidden" name="documentId" value={document.id} />
          <input type="hidden" name="clientId" value={clientId} />
          <input type="hidden" name="clientName" value={clientName} />
          <input type="hidden" name="clientTaxId" value={clientTaxId} />
          <input type="hidden" name="title" value={title} />
          <input type="hidden" name="status" value={status} />

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="clientSelect">{hu.client.singular}</Label>
              <ConfidenceBadge confidence={result.clientName.confidence} />
            </div>
            <FieldHint quote={result.clientName.quote} />
            <Select
              items={{ [NEW_CLIENT_SENTINEL]: "+ Új ügyfél létrehozása", ...Object.fromEntries(clients.map((c) => [c.id, c.name])) }}
              value={clientId}
              onValueChange={(v) => v && setClientId(v)}
            >
              <SelectTrigger id="clientSelect" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW_CLIENT_SENTINEL}>+ Új ügyfél létrehozása</SelectItem>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} {c.taxId ? `(${c.taxId})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {clientId === NEW_CLIENT_SENTINEL && (
              <div className="grid grid-cols-2 gap-3 rounded-md border p-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Ügyfél neve</Label>
                  <Input value={clientName} onChange={(e) => setClientName(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">{hu.client.taxId}</Label>
                  <Input value={clientTaxId} onChange={(e) => setClientTaxId(e.target.value)} />
                </div>
                <p className="col-span-2 text-xs text-muted-foreground">
                  Nincs egyértelmű egyezés a törzsadatban — jóváhagyáskor automatikusan létrejön ez az ügyfél.
                </p>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="title">{hu.campaign.singular} neve</Label>
            <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>

          <div className="space-y-2">
            <Label htmlFor="status">{hu.common.status}</Label>
            <Select items={hu.campaign.status} value={status} onValueChange={(v) => v && setStatus(v)}>
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(hu.campaign.status).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label>Hálózat-szegmensek (kinyert igény: {result.slotsRequested.value} slot)</Label>
              <ConfidenceBadge confidence={result.slotsRequested.confidence} />
            </div>
            {segments.map((segment, index) => (
              <SegmentEditor
                key={segment.localId}
                segment={segment}
                networks={networks}
                onChange={(next) => updateSegment(index, next)}
                onRemove={() => removeSegment(index)}
                removable={segments.length > 1}
              />
            ))}
            <Button type="button" variant="outline" size="sm" onClick={addSegment}>
              <Plus className="size-4" />
              Hálózat hozzáadása
            </Button>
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
