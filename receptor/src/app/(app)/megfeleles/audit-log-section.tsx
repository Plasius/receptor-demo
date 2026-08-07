import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { hu } from "@/lib/hu";
import type { AuditLogRow } from "@/server/compliance/queries";

export function AuditLogSection({ rows }: { rows: AuditLogRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit napló</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-sm text-muted-foreground">
          A legutóbbi {rows.length} bejegyzés — a napló egyetlen szerepkör számára sem szerkeszthető vagy törölhető
          (REQ-M12-02).
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Időpont</TableHead>
              <TableHead>Felhasználó</TableHead>
              <TableHead>Művelet</TableHead>
              <TableHead>Entitás</TableHead>
              <TableHead>Mező</TableHead>
              <TableHead>Régi érték</TableHead>
              <TableHead>Új érték</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  {hu.common.noData}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TableCell>
                <TableCell>{r.userName ?? "Rendszer"}</TableCell>
                <TableCell>
                  <Badge variant="outline">{hu.audit.action[r.action] ?? r.action}</Badge>
                </TableCell>
                <TableCell>
                  {r.entityType} <span className="text-xs text-muted-foreground">{r.entityId.slice(0, 8)}</span>
                </TableCell>
                <TableCell>{r.field ?? "—"}</TableCell>
                <TableCell className="max-w-48 truncate">{r.oldValue ?? "—"}</TableCell>
                <TableCell className="max-w-48 truncate">{r.newValue ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
