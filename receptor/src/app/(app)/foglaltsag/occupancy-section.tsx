import { prisma } from "@/server/db/client";
import { daysInRange, monthRange, toDateOnlyString } from "@/lib/dates";
import {
  getScreenAvailability,
  getScreenMonthCalendar,
  getScreenDayOccupancy,
  screenLabel,
} from "@/server/booking/queries";
import { NetworkMonthPicker } from "./network-month-picker";
import { SlotCalendar } from "./slot-calendar";
import { NetworkOverview } from "./network-overview";
import type { BookingFormContext } from "./booking-form";

/** Where the Foglaltság tab lives (Kampányok page); the month picker and links build on it. */
export const OCCUPANCY_PATH = "/kampanyok";

export function occupancyHref(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams({ tab: "foglaltsag" });
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v);
  return `${OCCUPANCY_PATH}?${search.toString()}`;
}

/**
 * Foglaltság tab of Kampányok: the whole network as a screen × day
 * percentage matrix, or — with a screen chosen — that screen's slot calendar
 * for the month. Network, screen and month come from the URL, so a view can
 * be linked (Lejátszók → Naptár).
 */
export async function OccupancySection({
  params,
  ctx,
  canEdit,
}: {
  params: { network?: string; screen?: string; year?: string; month?: string };
  ctx: BookingFormContext;
  canEdit: boolean;
}) {
  const networks = await prisma.network.findMany({ orderBy: { name: "asc" } });
  const network = params.network ? networks.find((n) => n.id === params.network) : networks[0];
  if (!network) {
    return <p className="text-muted-foreground">Előbb hozzon létre egy hálózatot a Helyszínek menüben.</p>;
  }

  const now = new Date();
  const year = params.year ? Number(params.year) : now.getUTCFullYear();
  const month0 = params.month ? Number(params.month) - 1 : now.getUTCMonth();
  const { start: monthStart, end: monthEnd } = monthRange(year, month0);

  // The network's sellable screens for the whole month — for labels and pickers.
  const monthScreens = await getScreenAvailability(prisma, network.id, monthStart, monthEnd);
  const screenOptions = monthScreens.map((s) => ({ locationId: s.locationId, label: `${screenLabel(s)} · ${s.name}` }));
  const calendarScreenId = monthScreens.find((s) => s.locationId === params.screen)?.locationId ?? null;
  const selectedScreen = monthScreens.find((s) => s.locationId === calendarScreenId);

  const [screenCalendar, overview] = await Promise.all([
    calendarScreenId ? getScreenMonthCalendar(calendarScreenId, monthStart, monthEnd, network.slotCount) : null,
    calendarScreenId
      ? null
      : getScreenDayOccupancy(
          network,
          monthScreens.map((s) => s.locationId),
          monthStart,
          monthEnd,
        ),
  ]);

  // The calendar's own dialogs book on the network shown, not the page default.
  const networkCtx = { ...ctx, networkId: network.id };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {network.name} — {network.slotCount} slot × {network.slotDurationSec} mp
        {selectedScreen ? ` · ${screenLabel(selectedScreen)}, ${selectedScreen.address ?? selectedScreen.name}` : ""}
      </p>
      <NetworkMonthPicker
        networks={networks}
        selectedNetworkId={network.id}
        screens={screenOptions}
        selectedScreenId={calendarScreenId}
        year={year}
        month0={month0}
      />
      {screenCalendar && calendarScreenId ? (
        <SlotCalendar
          ctx={networkCtx}
          locationId={calendarScreenId}
          slotCount={network.slotCount}
          days={screenCalendar.map((d) => ({ date: toDateOnlyString(d.date), slots: d.slots }))}
          canEdit={canEdit}
        />
      ) : (
        <NetworkOverview
          dates={daysInRange(monthStart, monthEnd).map(toDateOnlyString)}
          screens={(overview ?? []).map((row) => {
            const screen = monthScreens.find((m) => m.locationId === row.locationId)!;
            return {
              locationId: row.locationId,
              label: screenLabel(screen),
              name: screen.name,
              address: screen.address,
              days: row.days,
            };
          })}
          hrefFor={Object.fromEntries(
            monthScreens.map((m) => [
              m.locationId,
              occupancyHref({ network: network.id, screen: m.locationId, year: String(year), month: String(month0 + 1) }),
            ]),
          )}
        />
      )}
    </div>
  );
}
