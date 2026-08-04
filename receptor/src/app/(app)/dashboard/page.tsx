import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { getDashboardKpis, getNetworkBreakdown, getMonthlySeries } from "@/server/finance/queries";
import { monthRange } from "@/lib/dates";
import { KpiCards } from "./kpi-cards";
import { NetworkBreakdownTable } from "./network-breakdown-table";
import { MonthlyChart } from "./monthly-chart";

export default async function DashboardPage() {
  const now = new Date();
  const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const [kpis, breakdown, series] = await Promise.all([
    getDashboardKpis(now),
    getNetworkBreakdown(start, end),
    getMonthlySeries(12, now),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={hu.nav.dashboard} description={hu.app.tagline} />
      <KpiCards kpis={kpis} />
      <MonthlyChart series={series} />
      <NetworkBreakdownTable rows={breakdown} />
    </div>
  );
}
