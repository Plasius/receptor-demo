"use client";

import { useEffect, useState, useTransition } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toMajor } from "@/lib/money";
import { hu } from "@/lib/hu";
import { getScreenAvailabilityAction } from "@/server/booking/actions";
import type { ScreenAvailability } from "@/server/booking/queries";
import { ScreenPicker } from "./screen-picker";

export type MediaOption = { id: string; label: string };
export type CampaignOption = { id: string; title: string; clientId: string };

/** Everything the form needs that doesn't change per booking — passed once from the page. */
export type BookingFormContext = {
  networkId: string;
  clients: { id: string; name: string }[];
  campaigns: CampaignOption[];
  mediaNames: string[];
  mediaAssets: MediaOption[];
};

const NO_CAMPAIGN = "__none__";

/**
 * The booking dialog fills the viewport so every screen of the network is
 * visible at once in the picker (25+ tiles), next to the form fields.
 */
export const BOOKING_DIALOG_CLASS =
  "h-[calc(100dvh-2rem)] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] content-start sm:max-w-[calc(100vw-2rem)]";

export type BookingFormValues = {
  id?: string;
  networkId: string;
  /** Screens (location ids) the booking runs on. */
  locationIds: string[];
  campaignId?: string | null;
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
        {sequence.length === 0 && <span className="text-xs text-destructive">Adjon hozzá legalább egy kreatívot.</span>}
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
  ctx,
  initial,
  onSubmit,
  pending,
}: {
  ctx: BookingFormContext;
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
  const [startDate, setStartDate] = useState(initial?.startDate ?? "");
  const [endDate, setEndDate] = useState(initial?.endDate ?? "");
  const [campaignId, setCampaignId] = useState(initial?.campaignId ?? NO_CAMPAIGN);
  const [clientId, setClientId] = useState(initial?.clientId ?? "");
  const [screens, setScreens] = useState<string[]>(initial?.locationIds ?? []);
  const [availability, setAvailability] = useState<ScreenAvailability[] | null>(null);
  const [loadingAvailability, startAvailability] = useTransition();

  // Re-read availability only when the period changes — never on a timer.
  useEffect(() => {
    if (!startDate || !endDate) return;
    startAvailability(async () => {
      const result = await getScreenAvailabilityAction(ctx.networkId, startDate, endDate, initial?.id);
      setAvailability(result.ok ? result.screens : []);
    });
  }, [ctx.networkId, startDate, endDate, initial?.id]);

  const campaign = ctx.campaigns.find((c) => c.id === campaignId);
  const effectiveClientId = campaign ? campaign.clientId : clientId;
  const blocked = (availability ?? []).some((a) => screens.includes(a.locationId) && a.freeSlots.length === 0);
  const canSubmit =
    !pending &&
    !loadingAvailability &&
    availability !== null &&
    sequence.length > 0 &&
    screens.length > 0 &&
    !blocked &&
    !!effectiveClientId;

  return (
    <form action={onSubmit} className="grid gap-6 lg:grid-cols-[minmax(22rem,28rem)_1fr]">
      <input type="hidden" name="networkId" value={ctx.networkId} />
      <input type="hidden" name="campaignId" value={campaign ? campaign.id : ""} />
      <input type="hidden" name="clientId" value={effectiveClientId} />

      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="startDate">{hu.common.from}</Label>
            <Input
              id="startDate"
              name="startDate"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="endDateInclusive">{hu.common.to}</Label>
            <Input
              id="endDateInclusive"
              name="endDateInclusive"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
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
            <Label htmlFor="campaign">{hu.campaign.singular}</Label>
            <Select
              items={{
                [NO_CAMPAIGN]: "Nincs kampány",
                ...Object.fromEntries(ctx.campaigns.map((c) => [c.id, c.title])),
              }}
              value={campaignId}
              onValueChange={(v) => setCampaignId(String(v ?? NO_CAMPAIGN))}
            >
              <SelectTrigger id="campaign" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_CAMPAIGN}>Nincs kampány</SelectItem>
                {ctx.campaigns.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="clientId">{hu.client.singular}</Label>
            <Select
              items={Object.fromEntries(ctx.clients.map((c) => [c.id, c.name]))}
              value={effectiveClientId}
              onValueChange={(v) => setClientId(String(v ?? ""))}
              disabled={!!campaign}
            >
              <SelectTrigger id="clientId" className="w-full">
                <SelectValue placeholder="Válasszon ügyfelet" />
              </SelectTrigger>
              <SelectContent>
                {ctx.clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {campaign && <p className="text-xs text-muted-foreground">A kampány ügyfele.</p>}
          </div>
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
            {ctx.mediaNames.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>

        <div className="space-y-2">
          <Label>Kreatívok</Label>
          <MediaSequenceEditor mediaAssets={ctx.mediaAssets} sequence={sequence} onChange={setSequence} />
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
            A foglalás teljes havi díja az összes kiválasztott képernyőre együtt (nem képernyőnként), és minden naptári
            hónapban újra számlázódik, amíg a foglalás aktív. Ha egy kampányban több foglalás is aktív ugyanabban a
            hónapban, a kampány havi számlázott összege ezek Havi díjának összege (lásd: Kampány kiszámlázás).
          </p>
        </div>

        <DialogFooter>
          <Button type="submit" disabled={!canSubmit}>
            {hu.common.save}
          </Button>
        </DialogFooter>
      </div>

      <div className="space-y-2 lg:border-l lg:pl-6">
        <Label>Képernyők</Label>
        <p className="text-xs text-muted-foreground">
          Képernyőnként egy spot hurkonként; a slotot a rendszer osztja ki úgy, hogy a teljes időszakra szabad legyen.
          Ha bármelyik kiválasztott képernyő tele van, a foglalás nem jön létre.
        </p>
        <ScreenPicker
          availability={availability}
          loading={loadingAvailability}
          selected={screens}
          onChange={setScreens}
        />
      </div>
    </form>
  );
}
