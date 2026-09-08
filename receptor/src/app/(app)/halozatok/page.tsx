import { requirePermission } from "@/server/auth/guard";
import { getNetworkSummaries } from "@/server/masterdata/queries";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { NetworksSection } from "./networks-section";

export default async function HalozatokPage() {
  await requirePermission("manageMasterData");
  const networkSummaries = await getNetworkSummaries();

  return (
    <div>
      <PageHeader title={hu.nav.halozatok} description="Slot-szám, slot-hossz és eszközdarabszám hálózatonként." />
      <NetworksSection networks={networkSummaries} />
    </div>
  );
}
