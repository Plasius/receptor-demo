"use client";

import { useEffect, useState, useTransition } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toMajor } from "@/lib/money";
import { hu } from "@/lib/hu";
import { CAMPAIGN_STATUS_LABELS, type CampaignStatus } from "@/lib/campaign-status";
import { isPeriodFee } from "@/server/invoicing/proration";
import { getScreenAvailabilityAction } from "@/server/booking/actions";
import type { ScreenAvailability } from "@/server/booking/queries";
import { ScreenPicker } from "./screen-picker";

export type MediaOption = { id: string; label: string };

/** Everything the form needs that doesn't change per booking — passed once from the page. */
export type BookingFormContext = {
  networkId: string;
  /** Networks a new campaign can go on (shown as a picker when there is more than one). */
  networks?: { id: string; name: string; screens: number }[];
  clients: { id: string; name: string; isAgency: boolean }[];
  mediaAssets: MediaOption[];
};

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
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, inkluzív
  clientId: string;
  mediaName: string;
  mediaAssetId?: string | null;
  /** Round-robin rotation list, in play order. Empty means: no rotation, just mediaAssetId. */
  mediaSequence?: string[];
  mediaRotationLoops?: number;
  priceMinor: number;
  agencyFeeMinor?: number;
  status: CampaignStatus;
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
          <span className="text-xs text-amber-700 dark:text-amber-400">
            Még nincs kreatív: a foglalás menthető, a slot addig kimarad a lejátszásból.
          </span>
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
  const [clientId, setClientId] = useState(initial?.clientId ?? "");
  // Lemondva only for an existing campaign; Fut / Archivált follow the dates by themselves.
  // Agencies have no contract step: the order is the paperwork.
  const isAgencyClient = ctx.clients.find((c) => c.id === clientId)?.isAgency ?? false;
  const statusItems: Partial<Record<CampaignStatus, string>> = {
    ordered: CAMPAIGN_STATUS_LABELS.ordered,
    ...(isAgencyClient && initial?.status !== "contracted" ? {} : { contracted: CAMPAIGN_STATUS_LABELS.contracted }),
    ...(initial?.id ? { cancelled: CAMPAIGN_STATUS_LABELS.cancelled } : {}),
  };
  // Same rule as billing (invoicing/proration.ts): ≤ 1 month → whole-period fee.
  const feeBasis =
    startDate && endDate
      ? isPeriodFee({ startDate: new Date(startDate), endDate: new Date(new Date(endDate).getTime() + 86_400_000) })
        ? "period"
        : "month"
      : "period";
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

  const blocked = (availability ?? []).some((a) => screens.includes(a.locationId) && a.freeSlots.length === 0);
  const canSubmit =
    !pending &&
    !loadingAvailability &&
    availability !== null &&
    screens.length > 0 &&
    !blocked &&
    !!clientId;

  return (
    <form action={onSubmit} className="grid gap-6 lg:grid-cols-[minmax(22rem,28rem)_1fr]">
      <input type="hidden" name="networkId" value={ctx.networkId} />
      <input type="hidden" name="clientId" value={clientId} />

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
              items={statusItems}
              defaultValue={initial?.status ?? "ordered"}
            >
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(statusItems).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="mediaName">Kampány neve</Label>
            <Input id="mediaName" name="mediaName" defaultValue={initial?.mediaName} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clientId">{hu.client.singular}</Label>
            <Select
              items={Object.fromEntries(ctx.clients.map((c) => [c.id, c.name]))}
              value={clientId}
              onValueChange={(v) => setClientId(String(v ?? ""))}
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
          </div>
        </div>

        <div className="space-y-2">
          <Label>Kreatívok</Label>
          <MediaSequenceEditor mediaAssets={ctx.mediaAssets} sequence={sequence} onChange={setSequence} />
          <p className="text-xs text-muted-foreground">
            Ezeket a fájlokat töltik le a lejátszók. Egy kreatív esetén a slot mindig azt játssza; kettő vagy több
            esetén körbeforgásban, hálózati hurokként váltva a következőre.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="priceMajor">Hirdetési díj / {feeBasis === "month" ? "hónap" : "időszak"}</Label>
            <MoneyInput
              id="priceMajor"
              name="priceMajor"
              defaultValue={initial?.priceMinor !== undefined ? toMajor(initial.priceMinor) : undefined}
            />
          </div>
          {isAgencyClient && (
            <div className="space-y-2">
              <Label htmlFor="agencyFeeMajor">
                Ügynökségi megbízási díj / {feeBasis === "month" ? "hónap" : "időszak"} (opcionális)
              </Label>
              <MoneyInput
                id="agencyFeeMajor"
                name="agencyFeeMajor"
                defaultValue={initial?.agencyFeeMinor ? toMajor(initial.agencyFeeMinor) : undefined}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {feeBasis === "month"
              ? "Egy hónapnál hosszabb kampány: a díj havi, minden hónap elején előre számlázzuk; az induló, záró és lemondási hónap a futó napokkal arányos."
              : "Legfeljebb egy hónapos kampány: a díj a teljes időszakra szól; ha két naptári hónapot érint, a futó napok arányában oszlik meg a két havi számla között."}{" "}
            Az összes kiválasztott képernyőre együtt, nettó.
            {isAgencyClient &&
              " A számla a teljes hirdetési díjról szól; az ügynökségi díjat beszámítjuk, így az ügynökség a különbözetet utalja."}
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
          Ha bármelyik kiválasztott képernyő tele van, a kampány nem jön létre.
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

/**
 * Which network a new campaign (or an availability check) is for. A campaign
 * runs in exactly one network, so switching it starts the screen choice over.
 */
export function NetworkPicker({
  networks,
  value,
  onChange,
}: {
  networks: BookingFormContext["networks"];
  value: string;
  onChange: (networkId: string) => void;
}) {
  if (!networks || networks.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Hálózat</span>
      <select
        className="h-8 rounded-md border bg-background px-2"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Hálózat"
      >
        {networks.map((n) => (
          <option key={n.id} value={n.id}>
            {n.name} ({n.screens} képernyő)
          </option>
        ))}
      </select>
    </div>
  );
}
