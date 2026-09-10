import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DataQualityException } from "@/server/compliance/queries";

export function DataQualitySection({ exceptions }: { exceptions: DataQualityException[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Heti adatminőségi jelentés</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-sm text-muted-foreground">
          Nyitott kivételek: dokumentum nélküli szerződések, egyedi szerződés nélküli aktív helyszínek, közzétételi
          dátum nélküli jóváhagyott kampányok, hiányos eszköz-törzsadat (REQ-M12-10). Élőben számolt lista, nem
          tárolt pillanatkép.
        </p>
        {exceptions.length === 0 ? (
          <p className="text-center text-muted-foreground">Nincs nyitott kivétel.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kategória</TableHead>
                <TableHead>Leírás</TableHead>
                <TableHead>Felelős</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {exceptions.map((e, i) => (
                <TableRow key={i}>
                  <TableCell className="font-medium">{e.category}</TableCell>
                  <TableCell>{e.description}</TableCell>
                  <TableCell>{e.ownerName}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
