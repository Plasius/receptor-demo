"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Download, Film } from "lucide-react";
import { cancelBookingAction, deleteBookingAction } from "@/server/booking/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { hu } from "@/lib/hu";
import { CreativeCheckDialog } from "./creative-check-dialog";

type BookingRow = {
  id: string;
  slotIndex: number;
  startDate: string;
  endDate: string;
  mediaName: string;
  clientName: string;
  priceMinor: number;
  status: string;
  creativeCheckStatus: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  tentative: hu.booking.statusTentative,
  confirmed: hu.booking.statusConfirmed,
  cancelled: hu.booking.statusCancelled,
};

const CREATIVE_LABEL: Record<string, string> = {
  passed: "Megfelelt",
  failed: "Nem felelt meg",
};

function toCsv(rows: BookingRow[]): string {
  const header = ["Slot", "Kezdete", "Vége", "Ügyfél", "Média", "Ár (Ft)", "Státusz"];
  const lines = rows.map((r) =>
    [
      r.slotIndex + 1,
      r.startDate,
      r.endDate,
      r.clientName,
      r.mediaName,
      Math.round(r.priceMinor / 100),
      STATUS_LABEL[r.status] ?? r.status,
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(";"),
  );
  return [header.join(";"), ...lines].join("\n");
}

function downloadCsv(rows: BookingRow[]) {
  const csv = "﻿" + toCsv(rows); // BOM az Excel magyar ékezetek miatt
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `foglalasok_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function BookingsList({ bookings, canEdit }: { bookings: BookingRow[]; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();
  const [creativeTarget, setCreativeTarget] = useState<BookingRow | null>(null);

  function handleCancel(id: string) {
    startTransition(async () => {
      const result = await cancelBookingAction(id);
      if (result.ok) toast.success("Foglalás törölve.");
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => downloadCsv(bookings)}>
          <Download className="size-4" />
          CSV export
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Slot</TableHead>
            <TableHead>{hu.common.from}</TableHead>
            <TableHead>{hu.common.to}</TableHead>
            <TableHead>{hu.client.singular}</TableHead>
            <TableHead>{hu.booking.mediaName}</TableHead>
            <TableHead>{hu.common.amount}</TableHead>
            <TableHead>{hu.common.status}</TableHead>
            <TableHead>Kreatív</TableHead>
            {canEdit && <TableHead className="text-right">{hu.common.actions}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {bookings.map((b) => (
            <TableRow key={b.id}>
              <TableCell>{b.slotIndex + 1}.</TableCell>
              <TableCell>{formatDate(b.startDate)}</TableCell>
              <TableCell>{formatDate(b.endDate)}</TableCell>
              <TableCell>{b.clientName}</TableCell>
              <TableCell className="font-mono text-xs">{b.mediaName}</TableCell>
              <TableCell>{formatMoney(b.priceMinor)}</TableCell>
              <TableCell>
                <Badge variant={b.status === "cancelled" ? "outline" : "default"}>
                  {STATUS_LABEL[b.status] ?? b.status}
                </Badge>
              </TableCell>
              <TableCell>
                {b.creativeCheckStatus ? (
                  <Badge variant={b.creativeCheckStatus === "passed" ? "secondary" : "destructive"}>
                    {CREATIVE_LABEL[b.creativeCheckStatus] ?? b.creativeCheckStatus}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">Nincs ellenőrizve</span>
                )}
              </TableCell>
              {canEdit && (
                <TableCell className="text-right space-x-1.5">
                  {b.status !== "cancelled" && (
                    <>
                      <Button variant="outline" size="sm" onClick={() => setCreativeTarget(b)}>
                        <Film className="size-4" />
                      </Button>
                      {/* Cancelling keeps the row so the sales history stays
                          readable; deleting is for a booking entered by mistake. */}
                      <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleCancel(b.id)}>
                        Lemondás
                      </Button>
                    </>
                  )}
                  <DeleteButton
                    title={`${b.clientName} · ${b.slotIndex + 1}. slot foglalás`}
                    description="Végleges törlés. Csak akkor lehetséges, ha a foglaláshoz nincs lejátszási vagy pénzügyi adat — egyébként mondja le."
                    onDelete={() => deleteBookingAction(b.id)}
                  />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {creativeTarget && (
        <CreativeCheckDialog
          bookingId={creativeTarget.id}
          mediaName={creativeTarget.mediaName}
          onClose={() => setCreativeTarget(null)}
        />
      )}
    </div>
  );
}
