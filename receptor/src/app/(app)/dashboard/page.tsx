import { prisma } from "@/server/db/client";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { getDashboardKpis, getAllTimeKpis, getNetworkBreakdown, getMonthlySeries } from "@/server/finance/queries";
import { getSignageKpis } from "@/server/signage/queries";
import { monthRange } from "@/lib/dates";
import { KpiCards } from "./kpi-cards";
import { SignageKpiCards } from "./signage-kpi-cards";
import { NetworkBreakdownTable } from "./network-breakdown-table";
import { TrendChart } from "./trend-chart";

const ALL_NETWORKS_KEY = "__all__";

export default async function DashboardPage() {
  const now = new Date();
  const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const networks = await prisma.network.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });

  const [kpis, allTimeKpis, signageKpis, breakdown, companySeries, ...perNetworkSeries] = await Promise.all([
    getDashboardKpis(now),
    getAllTimeKpis(),
    getSignageKpis(now),
    getNetworkBreakdown(start, end),
    getMonthlySeries(12, now),
    ...networks.map((n) => getMonthlySeries(12, now, n.id)),
  ]);

  const monthLabel = new Intl.DateTimeFormat("hu-HU", { year: "numeric", month: "long" }).format(now);

  const seriesByNetwork: Record<string, typeof companySeries> = { [ALL_NETWORKS_KEY]: companySeries };
  networks.forEach((n, i) => {
    seriesByNetwork[n.id] = perNetworkSeries[i];
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.dashboard}
        description={`${hu.app.tagline} — a lenti számok a folyó naptári hónapra (${monthLabel}) vonatkoznak, a Pénzügy modulban rögzített bevételi/kiadási tételek alapján.`}
      />
      <KpiCards kpis={kpis} allTimeKpis={allTimeKpis} monthLabel={monthLabel} />
      <SignageKpiCards kpis={signageKpis} monthLabel={monthLabel} />
      <TrendChart
        seriesByNetwork={seriesByNetwork}
        networks={networks}
        allNetworksKey={ALL_NETWORKS_KEY}
      />
      <NetworkBreakdownTable rows={breakdown} />
    </div>
  );
}
