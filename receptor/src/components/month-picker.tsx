"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

const HU_MONTHS = [
  "Január", "Február", "Március", "Április", "Május", "Június",
  "Július", "Augusztus", "Szeptember", "Október", "November", "December",
];

function shiftMonth(year: number, month0: number, delta: number) {
  const d = new Date(Date.UTC(year, month0 + delta, 1));
  return { year: d.getUTCFullYear(), month0: d.getUTCMonth() };
}

export function MonthPicker({
  year,
  month0,
  basePath = "/dashboard",
  extraParams,
}: {
  year: number;
  month0: number;
  basePath?: string;
  /** Extra query params to preserve across navigation, e.g. which tab/sub-tab is active. */
  extraParams?: Record<string, string>;
}) {
  const prev = shiftMonth(year, month0, -1);
  const next = shiftMonth(year, month0, 1);

  function href(y: number, m0: number) {
    const params = new URLSearchParams({ year: String(y), month: String(m0 + 1), ...extraParams });
    return `${basePath}?${params.toString()}`;
  }

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="outline"
        size="icon"
        nativeButton={false}
        render={
          <Link href={href(prev.year, prev.month0)} aria-label="Előző hónap">
            <ChevronLeft className="size-4" />
          </Link>
        }
      />
      <span className="min-w-36 text-center text-sm font-medium">
        {HU_MONTHS[month0]} {year}
      </span>
      <Button
        variant="outline"
        size="icon"
        nativeButton={false}
        render={
          <Link href={href(next.year, next.month0)} aria-label="Következő hónap">
            <ChevronRight className="size-4" />
          </Link>
        }
      />
    </div>
  );
}
