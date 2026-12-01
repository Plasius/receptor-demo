"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateCampaignStatusAction, setProofSentAction, deleteCampaignAction } from "@/server/campaign/actions";
import { Download, ImageIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { EditCampaignButton } from "./edit-campaign-button";
import { OrderCell } from "./order-cell";
import { ProofPhotosCell } from "./proof-photos-cell";
import type { BookingFormContext, BookingFormValues } from "../foglaltsag/booking-form";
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { hu } from "@/lib/hu";
import {
  CAMPAIGN_PHASE_LABELS,
  CAMPAIGN_STATUS_LABELS,
  isFinishedPhase,
  type CampaignPhase,
} from "@/lib/campaign-status";

type CampaignRow = {
  id: string;
  title: string;
  status: string;
  phase: CampaignPhase;
  clientName: string;
  startDate: string;
  endDate: string;
  networkNames: string[];
  networkId: string;
  screenCount: number;
  edit: BookingFormValues;
  priceMinor: number;
  agencyFeeMinor: number;
  feeBasis: "period" | "month";
  documentId: string | null;
  hasInvoices: boolean;
  clientIsAgency: boolean;
  proofSentAt: string | null;
  hasProofImage: boolean;
  proofSites: { locationId: string; address: string; photo: { id: string; takenAt: string; uploaded: boolean } | null }[];
  proofPhotosNotNeeded: boolean;
  delivery: {
    deliveredPlays: number;
    expectedPlays: number;
    deliveryRatio: number;
    belowGuarantee: boolean;
  } | null;
};

/**
 * Machine-measured delivery for the current month, alongside the client sign-off columns, and the
 * proof-of-play downloads for the whole campaign — those stay once the campaign has ended (its
 * month's figures are gone from this column then; NORDMARKT, 2026-12-01).
 */
function DeliveryCell({
  delivery,
  campaignId,
  started,
}: {
  delivery: CampaignRow["delivery"];
  campaignId: string;
  started: boolean;
}) {
  const hasMonth = !!delivery && delivery.expectedPlays > 0;
  if (!hasMonth && !started) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const pct = hasMonth ? (delivery.deliveryRatio * 100).toFixed(1) : "";
  return (
    <div className="text-xs">
      {hasMonth ? (
        <>
          <p className={delivery.belowGuarantee ? "font-medium text-destructive" : "font-medium"}>{pct}%</p>
          <p className="text-muted-foreground">
            {delivery.deliveredPlays.toLocaleString("hu-HU")} / {delivery.expectedPlays.toLocaleString("hu-HU")}
          </p>
          {delivery.belowGuarantee && <Badge variant="destructive">{hu.signage.belowGuarantee}</Badge>}
        </>
      ) : (
        <p className="text-muted-foreground">e hónapban nem futott</p>
      )}
      {/* Client proof of play for the whole campaign, by site: PDF and an editable Word copy. */}
      <a
        className="inline-flex items-center gap-1 underline"
        href={`/api/campaigns/${campaignId}/proof-of-play?format=pdf`}
        target="_blank"
        rel="noreferrer"
      >
        <Download className="size-3" />
        Lejátszási igazolás (PDF)
      </a>
      <a className="inline-flex items-center gap-1 underline" href={`/api/campaigns/${campaignId}/proof-of-play`}>
        <Download className="size-3" />
        Lejátszási igazolás (Word)
      </a>
    </div>
  );
}

const PHASE_VARIANT: Record<CampaignPhase, "default" | "outline" | "secondary" | "destructive"> = {
  ordered: "outline",
  contracted: "outline",
  running: "default",
  archived: "secondary",
  cancelled: "destructive",
};

/**
 * Fut / Archivált come from the dates, so they are shown as a badge; the
 * stored status (Megrendelve / Szerződve / Lemondva) stays editable until the
 * campaign is archived — e.g. a contract signed while it already runs.
 */
function StatusCell({
  campaignId,
  status,
  phase,
  canEdit,
}: {
  campaignId: string;
  status: string;
  phase: CampaignPhase;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const badge = <Badge variant={PHASE_VARIANT[phase]}>{CAMPAIGN_PHASE_LABELS[phase]}</Badge>;
  const derived = phase === "running" || phase === "archived";

  if (!canEdit || phase === "archived") {
    return (
      <div className="flex flex-col items-start gap-1">
        {badge}
        {derived && status === "contracted" && <span className="text-xs text-muted-foreground">Szerződve</span>}
      </div>
    );
  }

  function handleChange(value: string | null) {
    if (!value || value === status) return;
    startTransition(async () => {
      const result = await updateCampaignStatusAction(campaignId, value);
      if (!result.ok) toast.error(result.error);
      else if (result.warning) toast.warning(result.warning);
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {derived && badge}
      <Select items={CAMPAIGN_STATUS_LABELS} value={status} onValueChange={handleChange} disabled={pending}>
        <SelectTrigger className="h-8 w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(CAMPAIGN_STATUS_LABELS).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Proof of play: the day the confirmation image went to the client, and the
 * image itself if it was uploaded. One small dialog sets, changes or clears both.
 */
function ProofOfPlayCell({ campaign, canEdit }: { campaign: CampaignRow; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  function handleSave(formData: FormData) {
    startTransition(async () => {
      const result = await setProofSentAction(formData);
      if (result.ok) {
        toast.success("Visszaigazolás rögzítve.");
        setOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <div className="flex flex-col items-start gap-1 text-xs">
      {campaign.proofSentAt ? (
        <span>Visszaigazoló kép elküldve: {formatDate(campaign.proofSentAt)}</span>
      ) : (
        <span className="text-muted-foreground">Nincs elküldve</span>
      )}
      {campaign.hasProofImage && (
        <a
          href={`/api/campaigns/${campaign.id}/proof`}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-1 font-medium hover:underline"
        >
          <ImageIcon className="size-3.5" />
          Kép megnyitása
        </a>
      )}
      {canEdit && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger
            render={
              <Button size="sm" variant="ghost" className="h-6 px-1 text-xs">
                {campaign.proofSentAt ? "Módosítás" : "Rögzítés"}
              </Button>
            }
          />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Visszaigazoló kép — {campaign.title}</DialogTitle>
            </DialogHeader>
            <form action={handleSave} className="space-y-4">
              <input type="hidden" name="campaignId" value={campaign.id} />
              <div className="space-y-2">
                <Label htmlFor={`proof-date-${campaign.id}`}>Elküldés dátuma</Label>
                <Input
                  id={`proof-date-${campaign.id}`}
                  name="proofSentAt"
                  type="date"
                  defaultValue={campaign.proofSentAt ?? new Date().toISOString().slice(0, 10)}
                />
                <p className="text-xs text-muted-foreground">Üresen hagyva törli a rögzítést.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`proof-image-${campaign.id}`}>Kép (opcionális)</Label>
                <Input id={`proof-image-${campaign.id}`} name="image" type="file" accept="image/jpeg,image/png,image/webp" />
                {campaign.hasProofImage && (
                  <p className="text-xs text-muted-foreground">Új kép feltöltése lecseréli a mostanit.</p>
                )}
              </div>
              <DialogFooter>
                <Button type="submit" disabled={pending}>
                  {hu.common.save}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function CampaignsList({
  campaigns,
  bookingCtx,
  canEdit,
  canPhotograph,
}: {
  campaigns: CampaignRow[];
  /** Null when the viewer can't edit bookings. */
  bookingCtx: BookingFormContext | null;
  canEdit: boolean;
  /** May take or delete igazolóképek (admin, operator, field staff). */
  canPhotograph: boolean;
}) {
  // Lemondva / Archivált campaigns are kept (evidence, billing history) but
  // hidden by default — they no longer play or bill.
  const [showFinished, setShowFinished] = useState(false);
  const finished = campaigns.filter((c) => isFinishedPhase(c.phase)).length;
  const visible = showFinished ? campaigns : campaigns.filter((c) => !isFinishedPhase(c.phase));
  // Day-level only, so server and browser agree; a started campaign keeps its proof-of-play links.
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{hu.campaign.plural}</CardTitle>
          {finished > 0 && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={showFinished}
                onChange={(e) => setShowFinished(e.target.checked)}
                className="size-4"
              />
              Lemondott és archivált kampányok is ({finished})
            </label>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.campaign.singular}</TableHead>
              <TableHead>Időszak és díj</TableHead>
              <TableHead>{hu.common.status}</TableHead>
              <TableHead>Teljesítés (e hó)</TableHead>
              <TableHead>Dokumentumok</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  {hu.common.noData}
                </TableCell>
              </TableRow>
            )}
            {visible.map((c) => (
              <TableRow key={c.id}>
                {/* Name, client and reach in one cell, so the table fits a laptop window. */}
                <TableCell className="min-w-[7.5rem]">
                  <div className="font-medium [overflow-wrap:anywhere]">{c.title}</div>
                  {(c.edit.mediaSequence?.length ?? 0) === 0 && !c.edit.mediaAssetId && c.status !== "cancelled" && (
                    <Badge variant="outline" className="mt-0.5 border-amber-500 text-amber-700 dark:text-amber-400">
                      Nincs kreatív
                    </Badge>
                  )}
                  <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.clientName}</div>
                  <div className="text-xs text-muted-foreground">
                    {c.screenCount} képernyő · {c.networkNames.join(", ")}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="whitespace-nowrap">{formatDate(c.startDate)} –</div>
                  <div className="whitespace-nowrap">{formatDate(c.endDate)}</div>
                  <div className="mt-1">
                    {formatMoney(c.priceMinor)}
                    <span className="text-xs text-muted-foreground"> / {c.feeBasis === "period" ? "időszak" : "hónap"}</span>
                  </div>
                  {c.agencyFeeMinor > 0 && (
                    <div className="text-xs text-muted-foreground">ügynökségi díj: {formatMoney(c.agencyFeeMinor)}</div>
                  )}
                </TableCell>
                <TableCell>
                  <StatusCell campaignId={c.id} status={c.status} phase={c.phase} canEdit={canEdit} />
                </TableCell>
                <TableCell>
                  <DeliveryCell delivery={c.delivery} campaignId={c.id} started={c.status !== "cancelled" && c.startDate <= todayIso} />
                </TableCell>
                <TableCell>
                  <div className="space-y-2">
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">Visszaigazolás</div>
                      <ProofOfPlayCell campaign={c} canEdit={canEdit} />
                    </div>
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">Igazolókép</div>
                      <ProofPhotosCell
                        campaignId={c.id}
                        title={c.title}
                        sites={c.proofSites}
                        notNeeded={c.proofPhotosNotNeeded}
                        canPhotograph={canPhotograph}
                        canEdit={canEdit}
                      />
                    </div>
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">Megrendelő</div>
                      <OrderCell
                        campaignId={c.id}
                        hasSigned={c.documentId !== null}
                        isAgency={c.clientIsAgency}
                        canEdit={canEdit}
                      />
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex flex-col items-end gap-1">
                    {bookingCtx && <EditCampaignButton ctx={{ ...bookingCtx, networkId: c.networkId }} initial={c.edit} />}
                    {canEdit && (
                      <DeleteButton
                        title={c.title}
                        description="Csak akkor törölhető, ha nincs hozzá számla, pénzügyi tétel vagy lejátszási adat. Lefutott kampányt lemondani kell, nem törölni."
                        onDelete={() => deleteCampaignAction(c.id)}
                      />
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
