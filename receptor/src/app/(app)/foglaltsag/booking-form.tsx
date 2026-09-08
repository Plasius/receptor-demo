"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { DialogFooter } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toMajor } from "@/lib/money";
import { hu } from "@/lib/hu";

export type MediaOption = { id: string; label: string };

export type BookingFormValues = {
  id?: string;
  networkId: string;
  slotIndex: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, inkluzív
  clientId: string;
  mediaName: string;
  mediaAssetId?: string | null;
  /** Round-robin rotation list, in play order. Empty means: no rotation, just mediaAssetId. */
  mediaSequence?: string[];
  mediaRotationLoops?: number;
  priceMinor: number;
  status: "tentative" | "confirmed" | "cancelled";
  notes?: string;
};

/**
 * The slot's creative list: what it plays. One entry plays fixed; two or
 * more rotate, one per network-loop cycle, in add order.
 *
 * Replaces what used to be two separate controls — a single "Kreatív"
 * dropdown plus an optional rotation list — with one: a booking always needs
 * at least one creative, and a list of exactly one behaves identically to
 * the old single-select, so there was never a real reason to model them
 * separately.
 *
 * Local state, not the form's uncontrolled fields, because the list needs
 * add/remove — the submitted values ride along as one hidden input per item,
 * all sharing the name "mediaSequence" (FormData.getAll reads them back in
 * DOM order), which the server pulls out before the rest of the form goes
 * through the single-value booking schema.
 */
function MediaSequenceEditor({
  mediaAssets,
  sequence,
  onChange,
}: {
  mediaAssets: MediaOption[];
  sequence: string[];
  onChange: (next: string[]) => void;
}) {
  const byId = new Map(mediaAssets.map((m) => [m.id, m.label]));
  const available = mediaAssets.filter((m) => !sequence.includes(m.id));

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {sequence.length === 0 && (
          <span className="text-xs text-destructive">Adjon hozzá legalább egy kreatívot.</span>
        )}
        {sequence.map((id, i) => (
          <Badge key={id} variant="secondary" className="gap-1">
            {i + 1}. {byId.get(id) ?? id}
            <button
              type="button"
              onClick={() => onChange(sequence.filter((x) => x !== id))}
              aria-label={`${byId.get(id) ?? id} eltávolítása`}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}
      </div>
      {available.length > 0 && (
        <Select
          value=""
          onValueChange={(v) => {
            const id = String(v ?? "");
            if (id) onChange([...sequence, id]);
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="+ kreatív hozzáadása" />
          </SelectTrigger>
          <SelectContent>
            {available.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {sequence.map((id) => (
        <input key={id} type="hidden" name="mediaSequence" value={id} />
      ))}
    </div>
  );
}

export function BookingForm({
  networkId,
  slotCount,
  clients,
  mediaNames,
  mediaAssets,
  initial,
  onSubmit,
  pending,
}: {
  networkId: string;
  slotCount: number;
  clients: { id: string; name: string }[];
  mediaNames: string[];
  mediaAssets: MediaOption[];
  initial?: Partial<BookingFormValues>;
  onSubmit: (formData: FormData) => void;
  pending: boolean;
}) {
  // Existing bookings created before creatives were unified into one list may
  // still carry only the legacy single mediaAssetId (no BookingMedia rows) —
  // fall back to it so editing one doesn't show an empty, invalid list.
  const [sequence, setSequence] = useState<string[]>(
    initial?.mediaSequence && initial.mediaSequence.length > 0
      ? initial.mediaSequence
      : initial?.mediaAssetId
        ? [initial.mediaAssetId]
        : [],
  );

  return (
    <form action={onSubmit} className="space-y-4">
      <input type="hidden" name="networkId" value={networkId} />
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="slotIndex">{hu.booking.slotIndex}</Label>
          <Select
            name="slotIndex"
            items={Object.fromEntries(
              Array.from({ length: slotCount }, (_, i) => [String(i), `${i + 1}. slot`]),
            )}
            defaultValue={String(initial?.slotIndex ?? 0)}
          >
            <SelectTrigger id="slotIndex" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: slotCount }, (_, i) => (
                <SelectItem key={i} value={String(i)}>
                  {i + 1}. slot
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="status">{hu.common.status}</Label>
          <Select
            name="status"
            items={{
              tentative: hu.booking.statusTentative,
              confirmed: hu.booking.statusConfirmed,
              ...(initial?.id ? { cancelled: hu.booking.statusCancelled } : {}),
            }}
            defaultValue={initial?.status ?? "confirmed"}
          >
            <SelectTrigger id="status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tentative">{hu.booking.statusTentative}</SelectItem>
              <SelectItem value="confirmed">{hu.booking.statusConfirmed}</SelectItem>
              {initial?.id && <SelectItem value="cancelled">{hu.booking.statusCancelled}</SelectItem>}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="startDate">{hu.common.from}</Label>
          <Input id="startDate" name="startDate" type="date" defaultValue={initial?.startDate} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="endDateInclusive">{hu.common.to}</Label>
          <Input
            id="endDateInclusive"
            name="endDateInclusive"
            type="date"
            defaultValue={initial?.endDate}
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="clientId">{hu.client.singular}</Label>
        <Select
          name="clientId"
          items={Object.fromEntries(clients.map((c) => [c.id, c.name]))}
          defaultValue={initial?.clientId}
        >
          <SelectTrigger id="clientId" className="w-full">
            <SelectValue placeholder="Válasszon ügyfelet" />
          </SelectTrigger>
          <SelectContent>
            {clients.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="mediaName">{hu.booking.mediaName}</Label>
        <Input
          id="mediaName"
          name="mediaName"
          defaultValue={initial?.mediaName}
          list="media-name-suggestions"
          required
        />
        <datalist id="media-name-suggestions">
          {mediaNames.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>

      <div className="space-y-2">
        <Label>Kreatívok</Label>
        <MediaSequenceEditor mediaAssets={mediaAssets} sequence={sequence} onChange={setSequence} />
        <p className="text-xs text-muted-foreground">
          Ezeket a fájlokat töltik le a lejátszók. Egy kreatív esetén a slot mindig azt játssza; kettő vagy több
          esetén körbeforgásban, hálózati hurokként váltva a következőre.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="priceMajor">Havi díj (Ft)</Label>
        <Input
          id="priceMajor"
          name="priceMajor"
          type="number"
          min={0}
          step={1}
          defaultValue={initial?.priceMinor !== undefined ? toMajor(initial.priceMinor) : undefined}
        />
        <p className="text-xs text-muted-foreground">
          Ez az összeg slotonként/foglalásonként értendő, és minden naptári hónapban újra számlázódik, amíg a
          foglalás aktív — nem a teljes foglalási időszak egyszeri ára. Ha egy kampányban több slot is le van
          foglalva ugyanabban a hónapban, a kampány havi számlázott összege ezek Havi díjának összege (lásd:
          Pénzügy → Kampány kiszámlázás).
        </p>
      </div>

      <DialogFooter>
        <Button type="submit" disabled={pending || sequence.length === 0}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
