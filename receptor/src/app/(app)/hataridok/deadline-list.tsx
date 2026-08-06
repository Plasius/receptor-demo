"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { resolveDeadlineAction } from "@/server/contracts/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/dates";
import { hu } from "@/lib/hu";

type Deadline = {
  id: string;
  entityType: string;
  entityId: string;
  kind: string;
  dueAt: string;
  ownerName: string;
  escalationTier: number;
  resolvedAt: string | null;
  outcome: string | null;
  notes: string | null;
};

const TIER_VARIANT: Record<number, "outline" | "secondary" | "destructive"> = {
  0: "outline",
  1: "outline",
  2: "secondary",
  3: "destructive",
};
const TIER_LABEL: Record<number, string> = { 0: "Nyugodt", 1: "Havi", 2: "Heti", 3: "Napi" };

export function DeadlineList({ deadlines, canEdit }: { deadlines: Deadline[]; canEdit: boolean }) {
  const [resolveTarget, setResolveTarget] = useState<Deadline | null>(null);
  const [outcome, setOutcome] = useState("");
  const [pending, startTransition] = useTransition();

  const open = deadlines.filter((d) => !d.resolvedAt).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const resolved = deadlines.filter((d) => d.resolvedAt).sort((a, b) => b.dueAt.localeCompare(a.dueAt));

  function handleResolve() {
    if (!resolveTarget) return;
    startTransition(async () => {
      const res = await resolveDeadlineAction(resolveTarget.id, outcome);
      if (res.ok) {
        toast.success("Határidő lezárva.");
        setResolveTarget(null);
        setOutcome("");
      } else {
        toast.error(res.error);
      }
    });
  }

  function renderTable(rows: Deadline[], title: string) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Esedékesség</TableHead>
                <TableHead>Típus</TableHead>
                <TableHead>Felelős</TableHead>
                <TableHead>Sürgősség</TableHead>
                <TableHead>Kimenetel</TableHead>
                {canEdit && <TableHead className="text-right">{hu.common.actions}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    {hu.common.noData}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>{formatDate(d.dueAt)}</TableCell>
                  <TableCell>{hu.deadline.kind[d.kind] ?? d.kind}</TableCell>
                  <TableCell>{d.ownerName}</TableCell>
                  <TableCell>
                    <Badge variant={TIER_VARIANT[d.escalationTier] ?? "outline"}>
                      {TIER_LABEL[d.escalationTier] ?? d.escalationTier}
                    </Badge>
                  </TableCell>
                  <TableCell>{d.outcome ?? "—"}</TableCell>
                  {canEdit && (
                    <TableCell className="text-right">
                      {!d.resolvedAt && (
                        <Button size="sm" variant="outline" onClick={() => setResolveTarget(d)}>
                          Lezárás
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {renderTable(open, "Nyitott határidők")}
      {renderTable(resolved, "Lezárt határidők")}

      <Dialog open={resolveTarget !== null} onOpenChange={(open) => !open && setResolveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Határidő lezárása</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Input placeholder="Kimenetel (pl. meghosszabbítva, felmondva)" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
            <DialogFooter>
              <Button onClick={handleResolve} disabled={pending}>
                {hu.common.save}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
