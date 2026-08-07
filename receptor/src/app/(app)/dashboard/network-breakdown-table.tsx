import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney, formatPercent } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { NetworkBreakdownRow } from "@/server/finance/queries";

export function NetworkBreakdownTable({ rows }: { rows: NetworkBreakdownRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Hálózatonkénti bontás — aktuális hónap</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Hálózat</TableHead>
              <TableHead>Bevétel</TableHead>
              <TableHead>Kiadás</TableHead>
              <TableHead>Fedezet</TableHead>
              <TableHead>Fedezeti hányad</TableHead>
              <TableHead>Kihasználtság (e havi napokra vetítve)</TableHead>
              <TableHead>Átlagos slot-bevétel/nap</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  Nincs hálózat.
                </TableCell>
              </TableRow>
            )}
            {rows.map((row) => (
              <TableRow key={row.networkId}>
                <TableCell className="font-medium">{row.networkName}</TableCell>
                <TableCell>{formatMoney(row.incomeMinor)}</TableCell>
                <TableCell>
                  {formatMoney(row.expenseMinor)}
                  {row.allocatedOverheadMinor !== 0 && (
                    <p className="text-xs text-muted-foreground">
                      ebből allokált központi költség: {formatMoney(row.allocatedOverheadMinor)}
                    </p>
                  )}
                </TableCell>
                <TableCell className={cn(row.marginMinor < 0 && "text-destructive")}>
                  {formatMoney(row.marginMinor)}
                </TableCell>
                <TableCell>{formatPercent(row.marginRatio)}</TableCell>
                <TableCell>{formatPercent(row.occupancy)}</TableCell>
                <TableCell>{formatMoney(row.avgRevenuePerSlotMinor)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
