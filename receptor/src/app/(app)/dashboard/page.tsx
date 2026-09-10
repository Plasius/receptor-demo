import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { getDashboardKpis, getAllTimeKpis, getNetworkBreakdown, getMonthlySeries } from "@/server/finance/queries";
import { getSignageKpis } from "@/server/signage/queries";
import { monthRange, toDateOnlyString } from "@/lib/dates";
import { listDeadlines } from "@/server/contracts/queries";
import { KpiCards } from "./kpi-cards";
import { SignageKpiCards } from "./signage-kpi-cards";
import { NetworkBreakdownTable } from "./network-breakdown-table";
import { TrendChart } from "./trend-chart";
import { DeadlineList } from "./deadline-list";
import { DeadlineCalendar } from "./deadline-calendar";
import { MonthPicker } from "@/components/month-picker";

const ALL_NETWORKS_KEY = "__all__";

type SearchParams = { tab?: string; view?: string; year?: string; month?: string };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const canEditDeadlines = can(user.role, "manageMasterData");
  const sp = await searchParams;

  const now = new Date();
  const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  // Deadlines' own month picker (independent of the current calendar month
  // above) — defaults to today's month, but ?year=/&month= from a prev/next
  // click stay in effect only within that tab.
  const deadlineYear = sp.year ? Number(sp.year) : now.getUTCFullYear();
  const deadlineMonth0 = sp.month ? Number(sp.month) - 1 : now.getUTCMonth();
  const { start: deadlineMonthStart, end: deadlineMonthEnd } = monthRange(deadlineYear, deadlineMonth0);

  const networks = await prisma.network.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });

  const [kpis, allTimeKpis, signageKpis, breakdown, companySeries, deadlines, ...perNetworkSeries] =
    await Promise.all([
      getDashboardKpis(now),
      getAllTimeKpis(),
      getSignageKpis(now),
      getNetworkBreakdown(start, end),
      getMonthlySeries(12, now),
      listDeadlines({ includeResolved: true }),
      ...networks.map((n) => getMonthlySeries(12, now, n.id)),
    ]);

  const monthLabel = new Intl.DateTimeFormat("hu-HU", { year: "numeric", month: "long" }).format(now);

  const seriesByNetwork: Record<string, typeof companySeries> = { [ALL_NETWORKS_KEY]: companySeries };
  networks.forEach((n, i) => {
    seriesByNetwork[n.id] = perNetworkSeries[i];
  });

  const deadlineRows = deadlines.map((d) => ({
    id: d.id,
    entityType: d.entityType,
    entityId: d.entityId,
    kind: d.kind,
    dueAt: toDateOnlyString(d.dueAt),
    ownerName: d.ownerName,
    escalationTier: d.escalationTier,
    resolvedAt: d.resolvedAt ? toDateOnlyString(d.resolvedAt) : null,
    outcome: d.outcome,
    notes: d.notes,
  }));
  const deadlineMonthRows = deadlineRows.filter((r) => {
    const due = new Date(`${r.dueAt}T00:00:00.000Z`);
    return due >= deadlineMonthStart && due < deadlineMonthEnd;
  });

  const activeTab = sp.tab === "hataridok" ? "hataridok" : "attekintes";
  const activeView = sp.view === "calendar" ? "calendar" : "list";
  // Forces a fresh Tabs instance whenever any of these query params differ,
  // rather than re-rendering the same mounted instance with a new
  // defaultValue — Base UI warns on the latter, and a key covering every
  // param this page reads is simpler and more robust than trying to key
  // exactly the ones that matter for each nested Tabs individually.
  const tabsKey = `${sp.tab ?? ""}-${sp.view ?? ""}-${sp.year ?? ""}-${sp.month ?? ""}`;

  return (
    <div className="space-y-6">
      <PageHeader title={hu.nav.dashboard} description={hu.app.tagline} />
      {/* Keyed so a URL change (e.g. clicking a month arrow inside the
          Határidők/Naptár sub-tab) remounts with the new defaultValue instead
          of re-rendering the same instance — Base UI (correctly) warns if an
          already-mounted uncontrolled Tabs receives a new defaultValue. */}
      <Tabs key={tabsKey} defaultValue={activeTab}>
        <TabsList>
          <TabsTrigger value="attekintes">Áttekintés</TabsTrigger>
          <TabsTrigger value="hataridok">{hu.nav.hataridok}</TabsTrigger>
        </TabsList>

        <TabsContent value="attekintes" className="space-y-6 pt-4">
          <SignageKpiCards kpis={signageKpis} monthLabel={monthLabel} />
          <p className="text-sm text-muted-foreground">
            A lenti számok a folyó naptári hónapra ({monthLabel}) vonatkoznak, a Cash flow modulban rögzített
            bevételi/kiadási tételek alapján.
          </p>
          <KpiCards kpis={kpis} allTimeKpis={allTimeKpis} monthLabel={monthLabel} />
          <TrendChart seriesByNetwork={seriesByNetwork} networks={networks} allNetworksKey={ALL_NETWORKS_KEY} />
          <NetworkBreakdownTable rows={breakdown} />
        </TabsContent>

        <TabsContent value="hataridok" className="space-y-4 pt-4">
          <p className="text-sm text-muted-foreground">
            Keretszerződés-hosszabbítások, egyedi szerződés-lejáratok és egyéb határidők — egy helyen, felelőssel.
          </p>
          <Tabs key={tabsKey} defaultValue={activeView}>
            <TabsList>
              <TabsTrigger value="list">Lista</TabsTrigger>
              <TabsTrigger value="calendar">Naptár</TabsTrigger>
            </TabsList>
            <TabsContent value="list" className="pt-4">
              <DeadlineList deadlines={deadlineRows} canEdit={canEditDeadlines} />
            </TabsContent>
            <TabsContent value="calendar" className="pt-4">
              <div className="mb-4">
                <MonthPicker
                  year={deadlineYear}
                  month0={deadlineMonth0}
                  extraParams={{ tab: "hataridok", view: "calendar" }}
                />
              </div>
              <DeadlineCalendar year={deadlineYear} month0={deadlineMonth0} deadlines={deadlineMonthRows} />
            </TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>
    </div>
  );
}
