import "server-only";
import { prisma } from "@/server/db/client";
import { addWorkingDays } from "@/lib/dates";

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
  clientName: string;
  startDate: Date;
  endDate: Date;
  networkNames: string[];
  bookingCount: number;
  totalMonthlyPriceMinor: number;
  documentId: string | null;
  hasInvoices: boolean;
  approvalStatus: string;
  createdById: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  firstPublicationDate: Date | null;
  proofSentAt: Date | null;
  acceptanceStatus: string;
};

/** Kampányok listája, hálózat-összesítéssel és havi díj-összeggel (az aktív foglalások alapján). */
export async function listCampaigns(): Promise<CampaignListRow[]> {
  const campaigns = await prisma.campaign.findMany({
    include: {
      client: true,
      bookings: { where: { status: { not: "cancelled" } }, include: { network: true } },
      invoices: { select: { id: true }, take: 1 },
      createdBy: true,
      approvedBy: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return campaigns.map((c) => {
    const networkNames = [...new Set(c.bookings.map((b) => b.network.name))];
    return {
      id: c.id,
      title: c.title,
      status: c.status,
      clientName: c.client.name,
      startDate: c.startDate,
      endDate: c.endDate,
      networkNames,
      bookingCount: c.bookings.length,
      totalMonthlyPriceMinor: c.bookings.reduce((sum, b) => sum + b.priceMinor, 0),
      documentId: c.documentId,
      hasInvoices: c.invoices.length > 0,
      approvalStatus: c.approvalStatus,
      createdById: c.createdById,
      createdByName: c.createdBy?.name ?? null,
      approvedByName: c.approvedBy?.name ?? null,
      firstPublicationDate: c.firstPublicationDate,
      proofSentAt: c.proofSentAt,
      acceptanceStatus: c.acceptanceStatus,
    };
  });
}
