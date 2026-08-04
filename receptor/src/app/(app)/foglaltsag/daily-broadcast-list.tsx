"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/dates";
import { hu } from "@/lib/hu";
import type { CalendarSlotEntry } from "@/server/booking/queries";

function shiftDate(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function DailyBroadcastList({
  date,
  slots,
  networkId,
  year,
  month0,
}: {
  date: string;
  slots: (CalendarSlotEntry | null)[];
  networkId: string;
  year: number;
  month0: number;
}) {
  function hrefForDate(d: string) {
    const search = new URLSearchParams({
      network: networkId,
      year: String(year),
      month: String(month0 + 1),
      date: d,
    });
    return `/foglaltsag?${search.toString()}#napi`;
  }

  return (
    <Card className="print:border-none print:shadow-none">
      <CardHeader className="flex flex-row items-center justify-between print:hidden">
        <CardTitle>Napi adáslista — {formatDate(date)}</CardTitle>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            nativeButton={false}
            render={
              <Link href={hrefForDate(shiftDate(date, -1))}>
                <ChevronLeft className="size-4" />
              </Link>
            }
          />
          <Button
            variant="outline"
            size="icon"
            nativeButton={false}
            render={
              <Link href={hrefForDate(shiftDate(date, 1))}>
                <ChevronRight className="size-4" />
              </Link>
            }
          />
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="size-4" />
            Nyomtatás
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {slots.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between rounded-md border px-3 py-2">
            <span className="w-16 shrink-0 text-sm font-medium text-muted-foreground">{idx + 1}. slot</span>
            {entry ? (
              <>
                <span className="flex-1 font-mono text-sm">{entry.mediaName}</span>
                <span className="text-sm text-muted-foreground">{entry.clientName}</span>
                {entry.status === "tentative" && (
                  <Badge variant="outline" className="ml-2">
                    {hu.booking.statusTentative}
                  </Badge>
                )}
              </>
            ) : (
              <span className="flex-1 text-sm text-muted-foreground">— szabad —</span>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
