import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { toDateOnlyString, monthRange } from "@/lib/dates";
import { listDeadlines } from "@/server/contracts/queries";
import { DeadlineList } from "./deadline-list";
import { DeadlineCalendar } from "./deadline-calendar";
import { MonthPicker } from "./month-picker";

type SearchParams = { year?: string; month?: string };

export default async function HataridokPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const canEdit = can(user.role, "manageMasterData");
  const sp = await searchParams;

  const now = new Date();
  const year = sp.year ? Number(sp.year) : now.getUTCFullYear();
  const month0 = sp.month ? Number(sp.month) - 1 : now.getUTCMonth();
  const { start: monthStart, end: monthEnd } = monthRange(year, month0);

  const deadlines = await listDeadlines({ includeResolved: true });

  const rows = deadlines.map((d) => ({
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

  const monthRows = rows.filter((r) => {
    const due = new Date(`${r.dueAt}T00:00:00.000Z`);
    return due >= monthStart && due < monthEnd;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.hataridok}
        description="Keretszerződés-hosszabbítások, egyedi szerződés-lejáratok és egyéb határidők — egy helyen, felelőssel."
      />
      <Tabs defaultValue="list">
        <TabsList>
          <TabsTrigger value="list">Lista</TabsTrigger>
          <TabsTrigger value="calendar">Naptár</TabsTrigger>
        </TabsList>
        <TabsContent value="list" className="pt-4">
          <DeadlineList deadlines={rows} canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="calendar" className="pt-4">
          <div className="mb-4">
            <MonthPicker year={year} month0={month0} />
          </div>
          <DeadlineCalendar year={year} month0={month0} deadlines={monthRows} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
