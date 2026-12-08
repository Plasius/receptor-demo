import { redirect } from "next/navigation";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { ReadOnlyProvider } from "@/components/read-only";
import { latestPhotoBySite, listProofCampaigns } from "@/server/proof-photos/queries";
import { ProofCapture } from "./proof-capture";

export const dynamic = "force-dynamic";

/**
 * Igazolókép: at the start of a campaign, a photo of every screen that runs it.
 * Phone-first: pick the site (nearest first), then photograph its campaigns one
 * after the other. Where the field staff's installed app opens.
 */
export default async function IgazolokepPage() {
  const user = await requireUser();
  if (!can(user.role, "manageProofPhotos")) redirect("/kampanyok");
  const campaigns = await listProofCampaigns();
  const references = await latestPhotoBySite([...new Set(campaigns.flatMap((c) => c.sites.map((s) => s.locationId)))]);
  // The field staff's CMS is read-only; this page is the one place they act.
  return (
    <ReadOnlyProvider readOnly={false}>
      <ProofCapture campaigns={campaigns} references={references} />
    </ReadOnlyProvider>
  );
}
