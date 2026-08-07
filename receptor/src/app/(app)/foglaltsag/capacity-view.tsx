import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatPercent } from "@/lib/money";
import type { CapacityResult } from "@/server/booking/queries";

export type NetworkCapacityRow = { networkId: string; networkName: string; capacity: CapacityResult };

/** REQ-M13-03: konszolidált (összes hálózatra összesített) + hálózatonkénti kihasználtsági kép. */
export function ConsolidatedCapacityTable({ rows }: { rows: NetworkCapacityRow[] }) {
  const totalSlotDays = rows.reduce((sum, r) => sum + r.capacity.totalSlotDays, 0);
  const bookedSlotDays = rows.reduce((sum, r) => sum + r.capacity.bookedSlotDays, 0);
  const consolidatedOccupancy = totalSlotDays > 0 ? bookedSlotDays / totalSlotDays : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Konszolidált kihasználtság — összes hálózat</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4">
          Összesített kihasználtság: <span className="font-semibold">{formatPercent(consolidatedOccupancy)}</span> (
          {bookedSlotDays} / {totalSlotDays} slot-nap)
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Hálózat</TableHead>
              <TableHead className="text-right">Kihasználtság</TableHead>
              <TableHead className="text-right">Lefoglalt slot-napok</TableHead>
              <TableHead className="text-right">Összes slot-nap</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.networkId}>
                <TableCell className="font-medium">{r.networkName}</TableCell>
                <TableCell className="text-right">{formatPercent(r.capacity.occupancy)}</TableCell>
                <TableCell className="text-right">{r.capacity.bookedSlotDays}</TableCell>
                <TableCell className="text-right">{r.capacity.totalSlotDays}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function CapacityView({ capacity, slotCount }: { capacity: CapacityResult; slotCount: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">Kihasználtság</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-3xl font-semibold">{formatPercent(capacity.occupancy)}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">Lefoglalt slot-napok</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-3xl font-semibold">{capacity.bookedSlotDays}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">Összes slot-nap</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-3xl font-semibold">{capacity.totalSlotDays}</p>
          <p className="text-xs text-muted-foreground">{slotCount} slot × a hónap napjai</p>
        </CardContent>
      </Card>
    </div>
  );
}
