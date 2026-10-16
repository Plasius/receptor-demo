"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  updateCampaignStatusAction,
  approveCampaignAction,
  setFirstPublicationDateAction,
  recordProofSentAction,
  recordAcceptanceAction, deleteCampaignAction } from "@/server/campaign/actions";
import Link from "next/link";
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { EditCampaignButton } from "./edit-campaign-button";
import { OrderCell } from "./order-cell";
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

type CampaignRow = {
  id: string;
  title: string;
  status: string;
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
  approvalStatus: string;
  createdById: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  firstPublicationDate: string | null;
  proofSentAt: string | null;
  acceptanceStatus: string;
  delivery: {
    deliveredPlays: number;
    expectedPlays: number;
    deliveryRatio: number;
    belowGuarantee: boolean;
  } | null;
};

/** Machine-measured delivery for the current month, alongside the client sign-off columns. */
function DeliveryCell({
  delivery,
  campaignId,
  period,
}: {
  delivery: CampaignRow["delivery"];
  campaignId: string;
  period: string;
}) {
  if (!delivery || delivery.expectedPlays === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const pct = (delivery.deliveryRatio * 100).toFixed(1);
  return (
    <div className="text-xs">
      <p className={delivery.belowGuarantee ? "font-medium text-destructive" : "font-medium"}>{pct}%</p>
      <p className="text-muted-foreground">
        {delivery.deliveredPlays.toLocaleString("hu-HU")} / {delivery.expectedPlays.toLocaleString("hu-HU")}
      </p>
      {delivery.belowGuarantee && <Badge variant="destructive">{hu.signage.belowGuarantee}</Badge>}
      {/* The report reads persisted aggregates, so it only exists once the
          daily aggregation job has run for the period. */}
      <a
        className="inline-flex items-center gap-1 underline"
        href={`/api/proof-of-play/${campaignId}/${period}/pdf`}
        target="_blank"
        rel="noreferrer"
      >
        <Download className="size-3" />
        {hu.signage.downloadReport}
      </a>
    </div>
  );
}

const STATUS_VARIANT: Record<string, "default" | "outline" | "secondary" | "destructive"> = {
  tentative: "outline",
  confirmed: "default",
  closed: "secondary",
  cancelled: "destructive",
};

const ACCEPTANCE_VARIANT: Record<string, "outline" | "secondary" | "default"> = {
  pending: "outline",
  accepted: "default",
  objected: "secondary",
};

function StatusCell({ campaignId, status, canEdit }: { campaignId: string; status: string; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();

  if (!canEdit) {
    return <Badge variant={STATUS_VARIANT[status] ?? "outline"}>{hu.campaign.status[status] ?? status}</Badge>;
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
    <Select items={hu.campaign.status} value={status} onValueChange={handleChange} disabled={pending}>
      <SelectTrigger className="h-8 w-40">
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
  );
}

function ApprovalCell({ campaign, canEdit, currentUserId }: { campaign: CampaignRow; canEdit: boolean; currentUserId: string }) {
  const [pending, startTransition] = useTransition();
  const isApproved = campaign.approvalStatus === "approved";
  const isSelfCreated = campaign.createdById !== null && campaign.createdById === currentUserId;

  function handleApprove() {
    startTransition(async () => {
      const result = await approveCampaignAction(campaign.id);
      if (result.ok) toast.success("Kampány jóváhagyva.");
      else toast.error(result.error);
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <Badge variant={isApproved ? "default" : "outline"}>{hu.campaign.approvalStatus[campaign.approvalStatus]}</Badge>
      {campaign.createdByName && <span className="text-xs text-muted-foreground">Felvette: {campaign.createdByName}</span>}
      {isApproved && campaign.approvedByName && (
        <span className="text-xs text-muted-foreground">Jóváhagyta: {campaign.approvedByName}</span>
      )}
      {canEdit && !isApproved && (
        <>
          <Button size="sm" variant="outline" onClick={handleApprove} disabled={pending || isSelfCreated}>
            {hu.campaign.approve}
          </Button>
          {isSelfCreated && <span className="text-xs text-muted-foreground">{hu.campaign.selfApprovalError}</span>}
        </>
      )}
    </div>
  );
}

function ProofOfPlayCell({ campaign, canEdit }: { campaign: CampaignRow; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();
  const [dateOpen, setDateOpen] = useState(false);

  function handleSetDate(formData: FormData) {
    startTransition(async () => {
      const result = await setFirstPublicationDateAction(formData);
      if (result.ok) {
        toast.success("Közzététel rögzítve.");
        setDateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleProofSent() {
    startTransition(async () => {
      const result = await recordProofSentAction(campaign.id);
      if (result.ok) toast.success("Igazoló kép elküldése rögzítve.");
      else toast.error(result.error);
    });
  }

  function handleAcceptance(acceptanceStatus: "accepted" | "objected") {
    startTransition(async () => {
      const formData = new FormData();
      formData.set("campaignId", campaign.id);
      formData.set("acceptanceStatus", acceptanceStatus);
      const result = await recordAcceptanceAction(formData);
      if (result.ok) toast.success("Rögzítve.");
      else toast.error(result.error);
    });
  }

  return (
    <div className="flex flex-col gap-1 text-xs">
      {campaign.firstPublicationDate ? (
        <span>{hu.campaign.firstPublicationDate}: {formatDate(campaign.firstPublicationDate)}</span>
      ) : canEdit ? (
        <Dialog open={dateOpen} onOpenChange={setDateOpen}>
          <DialogTrigger render={<Button size="sm" variant="outline">{hu.campaign.setFirstPublicationDate}</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{hu.campaign.setFirstPublicationDate} — {campaign.title}</DialogTitle>
            </DialogHeader>
            <form action={handleSetDate} className="space-y-4">
              <input type="hidden" name="campaignId" value={campaign.id} />
              <div className="space-y-2">
                <Label htmlFor={`fpd-${campaign.id}`}>{hu.campaign.firstPublicationDate}</Label>
                <Input id={`fpd-${campaign.id}`} name="firstPublicationDate" type="date" required />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={pending}>{hu.common.save}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : (
        <span className="text-muted-foreground">—</span>
      )}

      {campaign.firstPublicationDate && (
        <>
          {campaign.proofSentAt ? (
            <span>{hu.campaign.proofSentAt}: {formatDate(campaign.proofSentAt)}</span>
          ) : (
            canEdit && (
              <Button size="sm" variant="outline" onClick={handleProofSent} disabled={pending}>
                {hu.campaign.recordProofSent}
              </Button>
            )
          )}

          {campaign.proofSentAt && (
            <div className="flex items-center gap-2">
              <Badge variant={ACCEPTANCE_VARIANT[campaign.acceptanceStatus]}>
                {hu.campaign.acceptanceStatus[campaign.acceptanceStatus]}
              </Badge>
              {canEdit && campaign.acceptanceStatus === "pending" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => handleAcceptance("accepted")} disabled={pending}>
                    {hu.campaign.acceptCampaign}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleAcceptance("objected")} disabled={pending}>
                    {hu.campaign.objectCampaign}
                  </Button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function CampaignsList({
  campaigns,
  bookingCtx,
  canEdit,
  currentUserId,
  period,
}: {
  campaigns: CampaignRow[];
  /** Null when the viewer can't edit bookings. */
  bookingCtx: BookingFormContext | null;
  canEdit: boolean;
  currentUserId: string;
  period: string;
}) {
  // Lemondva / Lezárva campaigns are kept (evidence, billing history) but
  // hidden by default — they no longer play or bill.
  const [showFinished, setShowFinished] = useState(false);
  const finished = campaigns.filter((c) => c.status === "cancelled" || c.status === "closed").length;
  const visible = showFinished ? campaigns : campaigns.filter((c) => c.status !== "cancelled" && c.status !== "closed");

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
              Lemondott és lezárt kampányok is ({finished})
            </label>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.campaign.singular}</TableHead>
              <TableHead>{hu.client.singular}</TableHead>
              <TableHead>{hu.network.plural}</TableHead>
              <TableHead>Képernyők</TableHead>
              <TableHead>Hirdetési díj</TableHead>
              <TableHead>Időszak</TableHead>
              <TableHead>{hu.common.status}</TableHead>
              <TableHead>Jóváhagyás</TableHead>
              <TableHead>Teljesítés (e hó)</TableHead>
              <TableHead>Proof-of-play</TableHead>
              <TableHead>Megrendelő</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={11} className="text-center text-muted-foreground">
                  {hu.common.noData}
                </TableCell>
              </TableRow>
            )}
            {visible.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="max-w-[180px] whitespace-normal align-top font-medium">{c.title}</TableCell>
                <TableCell className="max-w-[160px] whitespace-normal align-top">{c.clientName}</TableCell>
                <TableCell className="max-w-[140px] whitespace-normal align-top">{c.networkNames.join(", ") || "—"}</TableCell>
                <TableCell className="align-top">{c.screenCount}</TableCell>
                <TableCell className="align-top">
                  <div className="whitespace-nowrap">
                    {formatMoney(c.priceMinor)}
                    <span className="text-xs text-muted-foreground"> / {c.feeBasis === "period" ? "időszak" : "hónap"}</span>
                  </div>
                  {c.agencyFeeMinor > 0 && (
                    <div className="text-xs whitespace-nowrap text-muted-foreground">
                      ügynökségi díj: −{formatMoney(c.agencyFeeMinor)}
                    </div>
                  )}
                </TableCell>
                <TableCell className="align-top whitespace-nowrap">
                  {formatDate(c.startDate)} – {formatDate(c.endDate)}
                </TableCell>
                <TableCell className="whitespace-normal align-top">
                  <StatusCell campaignId={c.id} status={c.status} canEdit={canEdit} />
                </TableCell>
                <TableCell className="max-w-[200px] whitespace-normal align-top">
                  <ApprovalCell campaign={c} canEdit={canEdit} currentUserId={currentUserId} />
                </TableCell>
                <TableCell className="max-w-[180px] whitespace-normal align-top">
                  <DeliveryCell delivery={c.delivery} campaignId={c.id} period={period} />
                </TableCell>
                <TableCell className="max-w-[220px] whitespace-normal align-top">
                  <ProofOfPlayCell campaign={c} canEdit={canEdit} />
                </TableCell>
                <TableCell className="align-top">
                  <OrderCell campaignId={c.id} hasSigned={c.documentId !== null} canEdit={canEdit} />
                </TableCell>
                <TableCell className="space-y-1 text-right align-top">
                  {canEdit && (
                    <Button
                      variant="outline"
                      size="sm"
                      nativeButton={false}
                      render={<Link href={`/foglaltsag?network=${c.networkId}&tab=lista`}>Foglaltság</Link>}
                    />
                  )}
                  {bookingCtx && <EditCampaignButton ctx={{ ...bookingCtx, networkId: c.networkId }} initial={c.edit} />}
                  {canEdit && (
                    <DeleteButton
                      title={c.title}
                      description="Csak akkor törölhető, ha nincs hozzá számla, pénzügyi tétel vagy lejátszási adat. Lefutott kampányt lezárni vagy lemondani kell, nem törölni."
                      onDelete={() => deleteCampaignAction(c.id)}
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
