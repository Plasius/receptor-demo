"use client";

import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toMajor } from "@/lib/money";
import type { MonthlyPoint } from "@/server/finance/queries";

const HU_MONTHS_SHORT = ["jan", "feb", "márc", "ápr", "máj", "jún", "júl", "aug", "szept", "okt", "nov", "dec"];

export function TrendChart({
  seriesByNetwork,
  networks,
  allNetworksKey,
}: {
  seriesByNetwork: Record<string, MonthlyPoint[]>;
  networks: { id: string; name: string }[];
  allNetworksKey: string;
}) {
  const [selected, setSelected] = useState(allNetworksKey);

  const data = useMemo(
    () =>
      (seriesByNetwork[selected] ?? []).map((p) => {
        const marginRatio = p.incomeMinor > 0 ? (p.incomeMinor - p.expenseMinor) / p.incomeMinor : 0;
        return {
          label: `${HU_MONTHS_SHORT[p.month - 1]} ${String(p.year).slice(2)}`,
          Bevétel: toMajor(p.incomeMinor),
          Kiadás: toMajor(p.expenseMinor),
          "EBIT-fedezethányad": Math.round(marginRatio * 1000) / 10, // %, 1 tizedesjegy
        };
      }),
    [seriesByNetwork, selected],
  );

  const items = {
    [allNetworksKey]: "Teljes vállalat",
    ...Object.fromEntries(networks.map((n) => [n.id, n.name])),
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle>Teljesítmény és trendek — gördülő 12 hónap</CardTitle>
        <Select items={items} value={selected} onValueChange={(v) => v && setSelected(v)}>
          <SelectTrigger className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={allNetworksKey}>Teljes vállalat</SelectItem>
            {networks.map((n) => (
              <SelectItem key={n.id} value={n.id}>
                {n.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
              <XAxis dataKey="label" fontSize={12} />
              <YAxis
                yAxisId="money"
                fontSize={12}
                tickFormatter={(v: number) => v.toLocaleString("hu-HU")}
              />
              <YAxis
                yAxisId="percent"
                orientation="right"
                fontSize={12}
                tickFormatter={(v: number) => `${v}%`}
              />
              <Tooltip
                formatter={(value, name) =>
                  name === "EBIT-fedezethányad"
                    ? `${Number(value).toLocaleString("hu-HU")}%`
                    : `${Number(value).toLocaleString("hu-HU")} Ft`
                }
              />
              <Legend />
              <Line
                yAxisId="money"
                type="monotone"
                dataKey="Bevétel"
                stroke="var(--color-primary)"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                yAxisId="money"
                type="monotone"
                dataKey="Kiadás"
                stroke="var(--color-destructive)"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                yAxisId="percent"
                type="monotone"
                dataKey="EBIT-fedezethányad"
                stroke="var(--color-chart-3, #8b5cf6)"
                strokeWidth={2}
                strokeDasharray="4 2"
                dot={{ r: 3 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
