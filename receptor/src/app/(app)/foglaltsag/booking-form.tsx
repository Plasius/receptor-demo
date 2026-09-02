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
 * Manages the round-robin creative list for a slot: add from the media
 * library, remove, reorder is implicit in add order, and how many network-loop
 * cycles each item plays before the next one takes over.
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
          <span className="text-xs text-muted-foreground">Nincs körbeforgó kreatív hozzáadva.</span>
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
            <SelectValue placeholder="+ kreatív hozzáadása a körhöz" />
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
  const [sequence, setSequence] = useState<string[]>(initial?.mediaSequence ?? []);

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
        <Label htmlFor="mediaAssetId">Kreatív (médiatár)</Label>
        <Select
          name="mediaAssetId"
          items={{ "": "— nincs hozzárendelve —", ...Object.fromEntries(mediaAssets.map((m) => [m.id, m.label])) }}
          defaultValue={initial?.mediaAssetId ?? ""}
        >
          <SelectTrigger id="mediaAssetId" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">— nincs hozzárendelve —</SelectItem>
            {mediaAssets.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          Ezt a fájlt töltik le a lejátszók. Enélkül a slot a hálózat tartalék kreatívját játssza.
        </p>
      </div>

      <div className="space-y-2">
        <Label>Körbeforgó kreatívok (opcionális)</Label>
        <MediaSequenceEditor mediaAssets={mediaAssets} sequence={sequence} onChange={setSequence} />
        {sequence.length > 0 && (
          <div className="flex items-center gap-2">
            <Label htmlFor="mediaRotationLoops" className="shrink-0 text-xs">
              Hány kör lejátszása után váltson a következőre
            </Label>
            <Input
              id="mediaRotationLoops"
              name="mediaRotationLoops"
              type="number"
              min={1}
              step={1}
              defaultValue={initial?.mediaRotationLoops ?? 1}
              className="w-24"
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Ha itt legalább egy kreatívot felvesz, a slot körbeforgásban játssza ezeket a fenti egyedi kreatív
          helyett — a lista végén a hurok újrakezdődik.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="priceMajor">Ár (Ft)</Label>
        <Input
          id="priceMajor"
          name="priceMajor"
          type="number"
          min={0}
          step={1}
          defaultValue={initial?.priceMinor !== undefined ? toMajor(initial.priceMinor) : undefined}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="notes">{hu.common.notes}</Label>
        <Input id="notes" name="notes" defaultValue={initial?.notes} />
      </div>

      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {hu.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
