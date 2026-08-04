import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatPercent } from "@/lib/money";
import type { CapacityResult } from "@/server/booking/queries";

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
