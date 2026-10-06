import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ScreenAvailability } from "@/server/booking/queries";

/**
 * Read-only availability for a set of screens and a period. Plain GET form
 * (server-rendered result), so it works for any signed-in role and the URL
 * can be shared. No screens ticked means all screens.
 */
export function AvailabilityCheck({
  networkId,
  from,
  to,
  allScreens,
  selectedIds,
  rows,
}: {
  networkId: string;
  from: string;
  to: string;
  allScreens: { locationId: string; label: string }[];
  selectedIds: string[];
  rows: ScreenAvailability[] | null;
}) {
  const selected = new Set(selectedIds);
  const freeCount = rows?.filter((r) => r.freeSlots.length > 0).length ?? 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Foglaltság ellenőrzése</CardTitle>
        </CardHeader>
        <CardContent>
          <form method="get" action="/foglaltsag" className="space-y-3">
            <input type="hidden" name="network" value={networkId} />
            <input type="hidden" name="tab" value="elerhetoseg" />
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="av-from">Kezdete</Label>
                <Input id="av-from" name="from" type="date" defaultValue={from} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="av-to">Vége</Label>
                <Input id="av-to" name="to" type="date" defaultValue={to} required />
              </div>
              <Button type="submit">Ellenőrzés</Button>
            </div>
            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">
                Képernyők ({selected.size > 0 ? `${selected.size} kiválasztva` : "mind"})
              </summary>
              <div className="mt-2 grid max-h-60 grid-cols-2 gap-1 overflow-y-auto md:grid-cols-3">
                {allScreens.map((s) => (
                  <label key={s.locationId} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="screen" value={s.locationId} defaultChecked={selected.has(s.locationId)} />
                    {s.label}
                  </label>
                ))}
              </div>
            </details>
          </form>
        </CardContent>
      </Card>

      {rows && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {freeCount} / {rows.length} képernyőn van szabad hely a teljes időszakra
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kód</TableHead>
                  <TableHead>Cím</TableHead>
                  <TableHead>Állapot</TableHead>
                  <TableHead>Szabad slotok (teljes időszak)</TableHead>
                  <TableHead className="text-right">Szabad slot-napok</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const pctFree = r.totalSlotDays > 0 ? 1 - r.bookedSlotDays / r.totalSlotDays : 0;
                  return (
                    <TableRow key={r.locationId}>
                      <TableCell className="font-mono text-xs">{r.code ?? "—"}</TableCell>
                      <TableCell>{r.address ?? r.name}</TableCell>
                      <TableCell>
                        {r.freeSlots.length > 0 ? <Badge>Szabad</Badge> : <Badge variant="destructive">Tele</Badge>}
                        {r.status === "suspended" && <Badge variant="outline" className="ml-1">felfüggesztve</Badge>}
                      </TableCell>
                      <TableCell>
                        {r.freeSlots.length > 0 ? r.freeSlots.map((i) => `${i + 1}.`).join(", ") : "—"}
                      </TableCell>
                      <TableCell className="text-right">{Math.round(pctFree * 100)}%</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
