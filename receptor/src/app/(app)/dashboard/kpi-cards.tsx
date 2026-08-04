import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { DashboardKpis } from "@/server/finance/queries";
import { cn } from "@/lib/utils";

function ChangeBadge({ current, previous }: { current: number; previous: number }) {
  if (previous === 0) return null;
  const change = (current - previous) / Math.abs(previous);
  const positive = change >= 0;
  return (
    <span className={cn("text-xs font-medium", positive ? "text-emerald-600" : "text-destructive")}>
      {positive ? "+" : ""}
      {(change * 100).toFixed(1)}% előző hónaphoz képest
    </span>
  );
}

export function KpiCards({ kpis, monthLabel }: { kpis: DashboardKpis; monthLabel: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">Havi bevétel ({monthLabel})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          <p className="text-3xl font-semibold">{formatMoney(kpis.incomeMinor)}</p>
          <ChangeBadge current={kpis.incomeMinor} previous={kpis.prevIncomeMinor} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">Havi kiadás ({monthLabel})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          <p className="text-3xl font-semibold">{formatMoney(kpis.expenseMinor)}</p>
          <ChangeBadge current={kpis.expenseMinor} previous={kpis.prevExpenseMinor} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">Havi fedezet ({monthLabel})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          <p className={cn("text-3xl font-semibold", kpis.marginMinor < 0 && "text-destructive")}>
            {formatMoney(kpis.marginMinor)}
          </p>
          <ChangeBadge current={kpis.marginMinor} previous={kpis.prevMarginMinor} />
        </CardContent>
      </Card>
    </div>
  );
}
