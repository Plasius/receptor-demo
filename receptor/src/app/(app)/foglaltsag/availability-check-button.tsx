import Link from "next/link";
import { CalendarSearch } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * "Can these screens take a campaign in this period?" — opens the read-only
 * check (Foglaltság → Foglaltság tab), which saves nothing. Kept apart from
 * "Új kampány" on purpose: creating a campaign is a commitment, looking is not.
 */
export function AvailabilityCheckButton({ networkId }: { networkId?: string }) {
  const href = `/foglaltsag?tab=elerhetoseg${networkId ? `&network=${networkId}` : ""}`;
  return (
    <Button variant="outline" nativeButton={false} render={<Link href={href} />}>
      <CalendarSearch className="size-4" />
      Szabad helyek ellenőrzése
    </Button>
  );
}
