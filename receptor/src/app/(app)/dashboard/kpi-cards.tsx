import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney, formatPercent } from "@/lib/money";
import type { AllTimeKpis, DashboardKpis } from "@/server/finance/queries";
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

export function KpiCards({
  kpis,
  allTimeKpis,
  monthLabel,
}: {
  kpis: DashboardKpis;
  allTimeKpis: AllTimeKpis;
  monthLabel: string;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Mindösszesen (teljes időszak)</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">Összes bevétel</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold">{formatMoney(allTimeKpis.incomeMinor)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">Összes kiadás</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold">{formatMoney(allTimeKpis.expenseMinor)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Összes fedezet <span className="font-normal">(EBIT, D&A nélkül)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className={cn("text-3xl font-semibold", allTimeKpis.marginMinor < 0 && "text-destructive")}>
                {formatMoney(allTimeKpis.marginMinor)}
              </p>
              <p className="text-xs text-muted-foreground">
                EBIT-fedezethányad: {formatPercent(allTimeKpis.marginRatio)}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      <div>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Ez a hónap ({monthLabel})</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">Havi bevétel</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className="text-3xl font-semibold">{formatMoney(kpis.incomeMinor)}</p>
              <ChangeBadge current={kpis.incomeMinor} previous={kpis.prevIncomeMinor} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">Havi kiadás</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className="text-3xl font-semibold">{formatMoney(kpis.expenseMinor)}</p>
              <ChangeBadge current={kpis.expenseMinor} previous={kpis.prevExpenseMinor} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Havi fedezet <span className="font-normal">(EBIT, D&A nélkül)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className={cn("text-3xl font-semibold", kpis.marginMinor < 0 && "text-destructive")}>
                {formatMoney(kpis.marginMinor)}
              </p>
              <p className="text-xs text-muted-foreground">EBIT-fedezethányad: {formatPercent(kpis.marginRatio)}</p>
              <ChangeBadge current={kpis.marginMinor} previous={kpis.prevMarginMinor} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
