import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { listCampaigns } from "@/server/campaign/queries";
import { CampaignsList } from "./campaigns-list";

export default async function KampanyokPage() {
  const user = await requireUser();
  const canEdit = can(user.role, "manageCampaigns");

  const campaigns = await listCampaigns();

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.kampanyok}
        description="Az ügyfél megrendelésétől a lezárásig — egy kampány több hálózaton, több sloton is átívelhet. A számlázás havonta, automatikusan történik minden hónapra, amikor a kampánynak volt aktív slotja."
      />
      <CampaignsList
        campaigns={campaigns.map((c) => ({
          id: c.id,
          title: c.title,
          status: c.status,
          clientName: c.clientName,
          startDate: c.startDate.toISOString().slice(0, 10),
          endDate: c.endDate.toISOString().slice(0, 10),
          networkNames: c.networkNames,
          bookingCount: c.bookingCount,
          totalMonthlyPriceMinor: c.totalMonthlyPriceMinor,
          documentId: c.documentId,
          hasInvoices: c.hasInvoices,
          approvalStatus: c.approvalStatus,
          createdById: c.createdById,
          createdByName: c.createdByName,
          approvedByName: c.approvedByName,
          firstPublicationDate: c.firstPublicationDate ? c.firstPublicationDate.toISOString().slice(0, 10) : null,
          proofSentAt: c.proofSentAt ? c.proofSentAt.toISOString().slice(0, 10) : null,
          acceptanceStatus: c.acceptanceStatus,
        }))}
        canEdit={canEdit}
        currentUserId={user.id}
      />
    </div>
  );
}
