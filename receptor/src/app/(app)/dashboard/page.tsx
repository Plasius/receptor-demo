import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";

export default function DashboardPage() {
  return (
    <div>
      <PageHeader title={hu.nav.dashboard} description={hu.app.tagline} />
      <p className="text-sm text-muted-foreground">
        A hálózatonkénti pénzügyi bontás és a KPI-kártyák a pénzügyi modul részeként épülnek fel.
      </p>
    </div>
  );
}
