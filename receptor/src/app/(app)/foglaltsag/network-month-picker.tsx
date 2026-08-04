"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const HU_MONTHS = [
  "Január", "Február", "Március", "Április", "Május", "Június",
  "Július", "Augusztus", "Szeptember", "Október", "November", "December",
];

function shiftMonth(year: number, month0: number, delta: number) {
  const d = new Date(Date.UTC(year, month0 + delta, 1));
  return { year: d.getUTCFullYear(), month0: d.getUTCMonth() };
}

export function NetworkMonthPicker({
  networks,
  selectedNetworkId,
  year,
  month0,
}: {
  networks: { id: string; name: string }[];
  selectedNetworkId: string;
  year: number;
  month0: number;
}) {
  const router = useRouter();
  const prev = shiftMonth(year, month0, -1);
  const next = shiftMonth(year, month0, 1);

  function buildHref(params: { network?: string; year?: number; month0?: number }) {
    const search = new URLSearchParams({
      network: params.network ?? selectedNetworkId,
      year: String(params.year ?? year),
      month: String((params.month0 ?? month0) + 1),
    });
    return `/foglaltsag?${search.toString()}`;
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Select
        items={Object.fromEntries(networks.map((n) => [n.id, n.name]))}
        value={selectedNetworkId}
        onValueChange={(v: string | null) => v && router.push(buildHref({ network: v }))}
      >
        <SelectTrigger className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {networks.map((n) => (
            <SelectItem key={n.id} value={n.id}>
              {n.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon"
          nativeButton={false}
          render={
            <Link href={buildHref({ year: prev.year, month0: prev.month0 })} aria-label="Előző hónap">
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
            <Link href={buildHref({ year: next.year, month0: next.month0 })} aria-label="Következő hónap">
              <ChevronRight className="size-4" />
            </Link>
          }
        />
      </div>
    </div>
  );
}
