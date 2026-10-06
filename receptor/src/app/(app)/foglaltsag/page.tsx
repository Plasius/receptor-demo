import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { daysInRange, monthRange, toDateOnly, toDateOnlyString } from "@/lib/dates";
import {
  getScreenAvailability,
  getScreenMonthCalendar,
  getScreenDayOccupancy,
  screenLabel,
} from "@/server/booking/queries";
import { NetworkMonthPicker } from "./network-month-picker";
import { NewBookingButton } from "./new-booking-button";
import { SlotCalendar } from "./slot-calendar";
import { NetworkOverview } from "./network-overview";
import { AvailabilityCheck } from "./availability-check";
import { BookingsList } from "./bookings-list";
import type { BookingFormContext } from "./booking-form";
import { INFO_MEDIA_TYPE } from "@/server/info/config";

type SearchParams = {
  network?: string;
  screen?: string;
  year?: string;
  month?: string;
  tab?: string;
  from?: string;
  to?: string;
  /** Preselect a campaign and open the new-booking dialog (link from Kampányok). */
  campaign?: string;
};

export default async function FoglaltsagPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const canEdit = can(user.role, "manageBookings");
  const raw = await searchParams;
  const one = (k: keyof SearchParams) => {
    const v = raw[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const tab = one("tab") === "elerhetoseg" ? "elerhetoseg" : one("tab") === "lista" ? "lista" : "naptar";

  const networks = await prisma.network.findMany({ orderBy: { name: "asc" } });
  const network = one("network") ? networks.find((n) => n.id === one("network")) : networks[0];

  const now = new Date();
  const year = one("year") ? Number(one("year")) : now.getUTCFullYear();
  const month0 = one("month") ? Number(one("month")) - 1 : now.getUTCMonth();
  const { start: monthStart, end: monthEnd } = monthRange(year, month0);

  if (!network) {
    return (
      <div>
        <PageHeader title={hu.nav.foglaltsag} />
        <p className="text-muted-foreground">Előbb hozzon létre egy hálózatot a Helyszínek menüben.</p>
      </div>
    );
  }

  // The network's sellable screens for the whole month — for labels and pickers.
  const monthScreens = await getScreenAvailability(prisma, network.id, monthStart, monthEnd);
  const screenOptions = monthScreens.map((s) => ({ locationId: s.locationId, label: `${screenLabel(s)} · ${s.name}` }));
  // On the availability tab "screen" is the checkbox list; elsewhere it's the single calendar screen.
  const calendarScreenId =
    tab !== "elerhetoseg" ? (monthScreens.find((s) => s.locationId === one("screen"))?.locationId ?? null) : null;

  const [clients, campaigns, mediaNames, mediaAssets] = await Promise.all([
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.campaign.findMany({
      where: { status: { not: "closed" } },
      orderBy: { title: "asc" },
      select: { id: true, title: true, clientId: true },
    }),
    prisma.booking
      .findMany({
        where: { networkId: network.id },
        distinct: ["mediaName"],
        select: { mediaName: true },
        orderBy: { mediaName: "asc" },
        take: 50,
      })
      .then((rows) => rows.map((r) => r.mediaName)),
    // Deliberately unfiltered: a network mixes screen and totem resolutions, so
    // filtering by dimension here would hide legitimate creatives.
    prisma.mediaAsset.findMany({ orderBy: { createdAt: "desc" } }),
  ]);

  const ctx: BookingFormContext = {
    networkId: network.id,
    clients,
    campaigns,
    mediaNames,
    mediaAssets: mediaAssets.map((m) => ({
      id: m.id,
      label:
        m.mediaType === INFO_MEDIA_TYPE
          ? `${m.filename} (élő infó képernyő)`
          : `${m.filename} (${m.widthPx}x${m.heightPx}, ${m.durationSec} mp)`,
    })),
  };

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

  // Availability tab: GET form, so the result is server-rendered and shareable.
  const from = one("from") ?? "";
  const to = one("to") ?? "";
  const checkedScreens = tab === "elerhetoseg" ? [raw.screen ?? []].flat().map(String) : [];
  let availabilityRows = null;
  if (tab === "elerhetoseg" && from && to) {
    const start = toDateOnly(from);
    const end = new Date(toDateOnly(to).getTime() + 24 * 60 * 60 * 1000);
    if (end > start) {
      const rows = await getScreenAvailability(prisma, network.id, start, end);
      availabilityRows = checkedScreens.length > 0 ? rows.filter((r) => checkedScreens.includes(r.locationId)) : rows;
    }
  }

  const codeById = new Map(monthScreens.map((s) => [s.locationId, screenLabel(s)]));
  const bookings = await prisma.booking.findMany({
    where: {
      networkId: network.id,
      startDate: { lt: monthEnd },
      endDate: { gt: monthStart },
      ...(calendarScreenId ? { screens: { some: { locationId: calendarScreenId } } } : {}),
    },
    include: { client: true, screens: { select: { locationId: true } } },
    orderBy: { startDate: "desc" },
  });

  const selectedScreen = monthScreens.find((s) => s.locationId === calendarScreenId);

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={hu.nav.foglaltsag}
          description={`${network.name} — ${network.slotCount} slot × ${network.slotDurationSec} mp${
            selectedScreen ? ` · ${screenLabel(selectedScreen)}, ${selectedScreen.address ?? selectedScreen.name}` : ""
          }`}
        />
        {canEdit && (
          <NewBookingButton
            key={one("campaign") ?? "new"}
            ctx={ctx}
            defaultLocationIds={calendarScreenId ? [calendarScreenId] : []}
            defaultCampaignId={campaigns.some((c) => c.id === one("campaign")) ? one("campaign") : undefined}
            defaultOpen={campaigns.some((c) => c.id === one("campaign"))}
          />
        )}
      </div>
      <NetworkMonthPicker
        networks={networks}
        selectedNetworkId={network.id}
        screens={screenOptions}
        selectedScreenId={calendarScreenId}
        year={year}
        month0={month0}
      />

      <Tabs key={tab} defaultValue={tab} className="mt-4">
        <TabsList>
          <TabsTrigger value="naptar">Naptár</TabsTrigger>
          <TabsTrigger value="lista">Lista</TabsTrigger>
          <TabsTrigger value="elerhetoseg">Foglaltság</TabsTrigger>
        </TabsList>

        <TabsContent value="naptar" className="pt-4">
          {screenCalendar && calendarScreenId ? (
            <SlotCalendar
              ctx={ctx}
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
                  `/foglaltsag?${new URLSearchParams({ network: network.id, screen: m.locationId, year: String(year), month: String(month0 + 1) })}`,
                ]),
              )}
            />
          )}
        </TabsContent>

        <TabsContent value="lista" className="pt-4">
          <BookingsList
            bookings={bookings.map((b) => ({
              id: b.id,
              screenCodes: b.screens.map((s) => codeById.get(s.locationId) ?? "?").sort(),
              startDate: toDateOnlyString(b.startDate),
              endDate: toDateOnlyString(new Date(b.endDate.getTime() - 24 * 60 * 60 * 1000)),
              mediaName: b.mediaName,
              clientName: b.client.name,
              priceMinor: b.priceMinor,
              status: b.status,
            }))}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="elerhetoseg" className="pt-4">
          <AvailabilityCheck
            networkId={network.id}
            from={from}
            to={to}
            allScreens={screenOptions}
            selectedIds={checkedScreens}
            rows={availabilityRows}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
