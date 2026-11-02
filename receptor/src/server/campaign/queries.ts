import "server-only";
import { prisma } from "@/server/db/client";
import { campaignPhase, type CampaignPhase } from "@/lib/campaign-status";
import { chargeForMonth, isPeriodFee } from "@/server/invoicing/proration";

/**
 * Why a campaign can't be deleted, in words an operator can act on — or null
 * if it can. A campaign that was on air or billed is kept as evidence; the way
 * to get rid of it is Lemondva, or simply its end date (Archivált); the list hides both.
 */
export function campaignDeleteBlockedMessage(
  status: string,
  counts: { invoices: number; financeEntries: number; playLogs: number },
): string | null {
  const reasons = [
    counts.playLogs > 0 && `már ment a képernyőkön (${counts.playLogs} lejátszási napló — ez a lejátszás bizonyítéka)`,
    counts.invoices > 0 && `számlázva lett (${counts.invoices} számla)`,
    counts.financeEntries > 0 && `pénzügyi tétel tartozik hozzá (${counts.financeEntries})`,
  ].filter(Boolean);
  if (reasons.length === 0) return null;
  const next =
    status === "cancelled"
      ? "Már le van mondva, így nem játszik és nem számlázódik — a Kampányok lista alapból elrejti."
      : "Helyette mondja le (Lemondva): akkor nem játszik, nem számlázódik tovább, és a lista elrejti. Lejárt kampány magától archiválódik.";
  return `Ez a kampány nem törölhető, mert ${reasons.join(", ")}. ${next}`;
}

export type CampaignListRow = {
  id: string;
  title: string;
  status: string;
  /** Stored status, or Fut / Archivált from the dates. */
  phase: CampaignPhase;
  clientName: string;
  startDate: Date;
  endDate: Date;
  networkId: string;
  networkNames: string[];
  screenCount: number;
  /** Hirdetési díj / időszak (see feeBasis). */
  priceMinor: number;
  /** Ügynökségi megbízási díj for the same period; 0 = none. */
  agencyFeeMinor: number;
  /** "period": the fees cover the whole campaign (≤ 1 month); "month": per month. */
  feeBasis: "period" | "month";
  documentId: string | null;
  hasInvoices: boolean;
  /** Agency client: no own Megrendelő to download (theirs is uploaded instead). */
  clientIsAgency: boolean;
  proofSentAt: Date | null;
  hasProofImage: boolean;
  /** Igazolókép per screen (site), by address: the photo, or null while it is still to take. */
  proofPhotosNotNeeded: boolean;
  proofSites: { locationId: string; address: string; photo: { id: string; takenAt: string; uploaded: boolean } | null }[];
  /** Everything the edit form needs (campaign = booking). */
  clientId: string;
  locationIds: string[];
  mediaAssetId: string | null;
  mediaSequence: string[];
  mediaRotationLoops: number;
  notes: string | null;
};

/** Kampányok listája: hálózat, képernyőszám, hirdetési és ügynökségi díj. */
export async function listCampaigns(): Promise<CampaignListRow[]> {
  const campaigns = await prisma.campaign.findMany({
    // A partner's own spots are managed in the partner portal, not here.
    where: { partnerId: null },
    include: {
      client: true,
      network: true,
      _count: { select: { screens: true } },
      screens: { select: { locationId: true, location: { select: { address: true, name: true } } } },
      proofPhotos: { select: { id: true, locationId: true, takenAt: true, source: true } },
      media: { orderBy: { position: "asc" }, select: { mediaAssetId: true } },
      invoices: { select: { id: true }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
  });

  return campaigns.map((c) => {
    return {
      id: c.id,
      title: c.title,
      status: c.status,
      phase: campaignPhase(c),
      clientName: c.client.name,
      startDate: c.startDate,
      endDate: c.endDate,
      networkId: c.networkId,
      networkNames: [c.network.name],
      screenCount: c._count.screens,
      priceMinor: c.priceMinor,
      agencyFeeMinor: c.agencyFeeMinor,
      feeBasis: isPeriodFee(c) ? ("period" as const) : ("month" as const),
      documentId: c.documentId,
      hasInvoices: c.invoices.length > 0,
      clientIsAgency: c.client.isAgency,
      proofSentAt: c.proofSentAt,
      hasProofImage: c.proofImagePath !== null,
      proofPhotosNotNeeded: c.proofPhotosNotNeeded,
      proofSites: c.screens
        .map((s) => {
          const p = c.proofPhotos.find((ph) => ph.locationId === s.locationId);
          return {
            locationId: s.locationId,
            address: s.location.address ?? s.location.name,
            photo: p ? { id: p.id, takenAt: p.takenAt.toISOString(), uploaded: p.source === "upload" } : null,
          };
        })
        .sort((a, b) => a.address.localeCompare(b.address, "hu")),
      clientId: c.clientId,
      locationIds: c.screens.map((s) => s.locationId),
      mediaAssetId: c.mediaAssetId,
      mediaSequence: c.media.map((m) => m.mediaAssetId),
      mediaRotationLoops: c.mediaRotationLoops,
      notes: c.notes,
    };
  });
}

export type ClientCampaignBillingSpot = {
  bookingId: string;
  networkName: string;
  screenCount: number;
  mediaName: string;
  priceMinor: number;
};

export type ClientCampaignBillingRow = {
  campaignId: string;
  campaignTitle: string;
  spots: ClientCampaignBillingSpot[];
  totalMinor: number;
  /** Agency fee netted in this month (net); the agency transfers totalMinor − this (+ VAT). */
  agencyFeeMinor: number;
  invoice: { id: string; invoiceNumber: string | null; status: string; grossAmountMinor: number } | null;
};

/**
 * Kampány kiszámlázás nézet: egy ügyfél adott hónapban futó kampányai.
 * Ugyanazt a "fut-e ebben a hónapban" szűrést használja, mint a tényleges
 * automatikus számlázás (createMonthlyDraftInvoiceForCampaign) — ez a nézet
 * csak megmutatja, mi fog/fogott számlázódni, nem hoz létre semmit.
 */
export async function getClientCampaignBillingForMonth(
  clientId: string,
  monthStart: Date,
  monthEnd: Date,
): Promise<ClientCampaignBillingRow[]> {
  const periodKey = monthStart.toISOString().slice(0, 7);

  const campaigns = await prisma.campaign.findMany({
    where: {
      clientId,
      // Cancelled ones too: the days run before cancelling are billed.
      startDate: { lt: monthEnd },
      endDate: { gt: monthStart },
    },
    include: {
      network: true,
      _count: { select: { screens: true } },
      invoices: { where: { billingPeriodStart: monthStart } },
    },
    orderBy: { title: "asc" },
  });

  return (
    campaigns
      .map((c) => {
        const charge = chargeForMonth(c, monthStart, monthEnd);
        const spots = [
          {
            bookingId: c.id,
            networkName: c.network.name,
            screenCount: c._count.screens,
            mediaName: c.title,
            priceMinor: charge.amountMinor,
          },
        ].filter((s) => s.priceMinor > 0);
        const invoice = c.invoices[0];
        return {
          campaignId: c.id,
          campaignTitle: `${c.title} (${periodKey})`,
          spots,
          totalMinor: spots.reduce((sum, s) => sum + s.priceMinor, 0),
          agencyFeeMinor: spots.length > 0 ? charge.agencyFeeMinor : 0,
          invoice: invoice
            ? {
                id: invoice.id,
                invoiceNumber: invoice.invoiceNumber,
                status: invoice.status,
                grossAmountMinor: invoice.grossAmountMinor,
              }
            : null,
        };
      })
      // Nothing to bill and nothing billed: not this client's month.
      .filter((row) => row.spots.length > 0 || row.invoice !== null)
  );
}
