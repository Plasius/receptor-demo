import "server-only";
import { prisma } from "@/server/db/client";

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
};

/** Kampányok listája, hálózat-összesítéssel és havi díj-összeggel (az aktív foglalások alapján). */
export async function listCampaigns(): Promise<CampaignListRow[]> {
  const campaigns = await prisma.campaign.findMany({
    include: {
      client: true,
      bookings: { where: { status: { not: "cancelled" } }, include: { network: true } },
      invoices: { select: { id: true }, take: 1 },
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
    };
  });
}
