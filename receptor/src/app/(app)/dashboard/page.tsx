import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { getDashboardKpis, getAllTimeKpis, getNetworkBreakdown, getMonthlySeries } from "@/server/finance/queries";
import { monthRange } from "@/lib/dates";
import { KpiCards } from "./kpi-cards";
import { NetworkBreakdownTable } from "./network-breakdown-table";
import { MonthlyChart } from "./monthly-chart";

export default async function DashboardPage() {
  const now = new Date();
  const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const [kpis, allTimeKpis, breakdown, series] = await Promise.all([
    getDashboardKpis(now),
    getAllTimeKpis(),
    getNetworkBreakdown(start, end),
    getMonthlySeries(12, now),
  ]);

  const monthLabel = new Intl.DateTimeFormat("hu-HU", { year: "numeric", month: "long" }).format(now);

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.dashboard}
        description={`${hu.app.tagline} — a lenti számok a folyó naptári hónapra (${monthLabel}) vonatkoznak, a Pénzügy modulban rögzített bevételi/kiadási tételek alapján.`}
      />
      <KpiCards kpis={kpis} allTimeKpis={allTimeKpis} monthLabel={monthLabel} />
      <MonthlyChart series={series} />
      <NetworkBreakdownTable rows={breakdown} />
    </div>
  );
}
