"use client";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { hu } from "@/lib/hu";

type Deadline = {
  id: string;
  kind: string;
  dueAt: string; // YYYY-MM-DD
  ownerName: string;
  escalationTier: number;
  resolvedAt: string | null;
};

const WEEKDAYS_HU = ["H", "K", "Sze", "Cs", "P", "Szo", "V"];

function weekdayIndexMonday0(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const jsDay = d.getUTCDay();
  return (jsDay + 6) % 7;
}

function daysInMonth(year: number, month0: number): string[] {
  const count = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(year, month0, i + 1));
    return d.toISOString().slice(0, 10);
  });
}

export function DeadlineCalendar({
  year,
  month0,
  deadlines,
}: {
  year: number;
  month0: number;
  deadlines: Deadline[];
}) {
  const days = daysInMonth(year, month0);
  const leadingBlanks = days.length > 0 ? weekdayIndexMonday0(days[0]) : 0;

  const byDay = new Map<string, Deadline[]>();
  for (const d of deadlines) {
    const list = byDay.get(d.dueAt) ?? [];
    list.push(d);
    byDay.set(d.dueAt, list);
  }

  return (
    <div>
      <div className="mb-2 grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
        {WEEKDAYS_HU.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {days.map((date) => {
          const dayNum = Number(date.slice(8, 10));
          const entries = byDay.get(date) ?? [];
          return (
            <div
              key={date}
              className={cn("min-h-20 rounded-md border p-1.5", entries.length === 0 ? "bg-muted/40" : "bg-background")}
            >
              <div className="mb-1 text-xs font-medium text-muted-foreground">{dayNum}</div>
              <div className="space-y-0.5">
                {entries.map((e) => (
                  <Badge
                    key={e.id}
                    variant={e.resolvedAt ? "outline" : e.escalationTier >= 3 ? "destructive" : e.escalationTier >= 2 ? "secondary" : "outline"}
                    className="block w-full truncate text-left text-[10px]"
                    title={`${hu.deadline.kind[e.kind] ?? e.kind} — ${e.ownerName}`}
                  >
                    {hu.deadline.kind[e.kind] ?? e.kind}
                  </Badge>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
