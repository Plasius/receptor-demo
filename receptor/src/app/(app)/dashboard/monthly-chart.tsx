"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toMajor } from "@/lib/money";
import type { MonthlyPoint } from "@/server/finance/queries";

const HU_MONTHS_SHORT = ["jan", "feb", "márc", "ápr", "máj", "jún", "júl", "aug", "szept", "okt", "nov", "dec"];

export function MonthlyChart({ series }: { series: MonthlyPoint[] }) {
  const data = series.map((p) => ({
    label: `${HU_MONTHS_SHORT[p.month - 1]} ${String(p.year).slice(2)}`,
    Bevétel: toMajor(p.incomeMinor),
    Kiadás: toMajor(p.expenseMinor),
  }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bevétel / kiadás — gördülő 12 hónap</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
              <XAxis dataKey="label" fontSize={12} />
              <YAxis fontSize={12} tickFormatter={(v: number) => v.toLocaleString("hu-HU")} />
              <Tooltip formatter={(value) => `${Number(value).toLocaleString("hu-HU")} Ft`} />
              <Legend />
              <Bar dataKey="Bevétel" fill="var(--color-primary)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Kiadás" fill="var(--color-destructive)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
