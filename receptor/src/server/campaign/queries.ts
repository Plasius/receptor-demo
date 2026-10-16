import "server-only";
import { prisma } from "@/server/db/client";
import { addWorkingDays } from "@/lib/dates";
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

export type CampaignApprovalCheck = { ok: true } | { ok: false; reason: string };

/**
 * 4-szem elv új kampány felvételekor: a jóváhagyó nem lehet azonos a
 * létrehozóval. Tiszta döntési függvény — actions.ts wrapper hívja auth-réteg
 * mögül, ugyanaz a minta mint a Phase 1 aktiválási kapuknál
 * (src/server/contracts/queries.ts) és a Phase 2 kifizetési jóváhagyásnál
 * (src/server/landlord-payments/queries.ts).
 */
export function checkCampaignApproval(
  campaign: { approvalStatus: string; createdById: string | null },
  approverId: string,
): CampaignApprovalCheck {
  if (campaign.approvalStatus === "approved") return { ok: false, reason: "A kampány már jóvá van hagyva." };
  if (campaign.createdById !== null && campaign.createdById === approverId) {
    return { ok: false, reason: "A jóváhagyó nem lehet azonos a létrehozóval (4-szem elv)." };
  }
  return { ok: true };
}

/** REQ-M4-08/proof-of-play: az igazoló kép elküldésének határideje — közzététel + 48 óra. */
export function computeProofSentDueAt(firstPublicationDate: Date): Date {
  return new Date(firstPublicationDate.getTime() + 48 * 60 * 60 * 1000);
}

/** Az elfogadási ablak határideje — elküldés + 2 MUNKANAP (nem naptári nap). */
export function computeAcceptanceDueAt(proofSentAt: Date): Date {
  return addWorkingDays(proofSentAt, 2);
}

/** Igaz, ha az elfogadási ablak lejárt anélkül, hogy kifejezett válasz érkezett volna — a napi seprés ekkor automatikusan "accepted"-re zárja. */
export function isAcceptanceAutoCloseDue(proofSentAt: Date, now: Date = new Date()): boolean {
  return computeAcceptanceDueAt(proofSentAt) <= now;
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
  approvalStatus: string;
  createdById: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  firstPublicationDate: Date | null;
  proofSentAt: Date | null;
  acceptanceStatus: string;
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
    include: {
      client: true,
      network: true,
      _count: { select: { screens: true } },
      screens: { select: { locationId: true } },
      media: { orderBy: { position: "asc" }, select: { mediaAssetId: true } },
      invoices: { select: { id: true }, take: 1 },
      createdBy: true,
      approvedBy: true,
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
      approvalStatus: c.approvalStatus,
      createdById: c.createdById,
      createdByName: c.createdBy?.name ?? null,
      approvedByName: c.approvedBy?.name ?? null,
      firstPublicationDate: c.firstPublicationDate,
      proofSentAt: c.proofSentAt,
      acceptanceStatus: c.acceptanceStatus,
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
