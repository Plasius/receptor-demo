import { redirect } from "next/navigation";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { ReadOnlyProvider } from "@/components/read-only";
import { listProofCampaigns } from "@/server/proof-photos/queries";
import { budapestDay } from "@/lib/budapest-time";
import { ProofCapture } from "./proof-capture";

export const dynamic = "force-dynamic";

/**
 * Igazolókép: at the start of a campaign, a photo of every screen that runs it.
 * Phone-first: pick the campaign, the phone's position picks the most likely
 * site, take one photo, upload. Where the field staff's installed app opens.
 */
export default async function IgazolokepPage() {
  const user = await requireUser();
  if (!can(user.role, "manageProofPhotos")) redirect("/kampanyok");
  const campaigns = await listProofCampaigns();
  // The field staff's CMS is read-only; this page is the one place they act.
  return (
    <ReadOnlyProvider readOnly={false}>
      <ProofCapture campaigns={campaigns} today={budapestDay(new Date()).toISOString().slice(0, 10)} />
    </ReadOnlyProvider>
  );
}
