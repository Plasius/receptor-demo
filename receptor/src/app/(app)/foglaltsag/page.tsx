import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { monthRange, toDateOnly, toDateOnlyString } from "@/lib/dates";
import { getMonthCalendar, getCapacity, getDailyBroadcastList } from "@/server/booking/queries";
import { NetworkMonthPicker } from "./network-month-picker";
import { NewBookingButton } from "./new-booking-button";
import { SlotCalendar } from "./slot-calendar";
import { BookingsList } from "./bookings-list";
import { CapacityView, ConsolidatedCapacityTable } from "./capacity-view";
import { DailyBroadcastList } from "./daily-broadcast-list";

type SearchParams = {
  network?: string;
  year?: string;
  month?: string;
  date?: string;
};

export default async function FoglaltsagPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  const canEdit = can(user.role, "manageBookings");
  const sp = await searchParams;

  const networks = await prisma.network.findMany({ orderBy: { name: "asc" } });
  const network = sp.network ? networks.find((n) => n.id === sp.network) : networks[0];

  const now = new Date();
  const year = sp.year ? Number(sp.year) : now.getUTCFullYear();
  const month0 = sp.month ? Number(sp.month) - 1 : now.getUTCMonth();
  const { start: monthStart, end: monthEnd } = monthRange(year, month0);

  const today = toDateOnly(now);
  const selectedDate = sp.date ? toDateOnly(sp.date) : today;

  if (!network) {
    return (
      <div>
        <PageHeader title={hu.nav.foglaltsag} />
        <p className="text-muted-foreground">Előbb hozzon létre egy hálózatot a Törzsadatok menüben.</p>
      </div>
    );
  }

  const clients = await prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const mediaNames = await prisma.booking
    .findMany({
      where: { networkId: network.id },
      distinct: ["mediaName"],
      select: { mediaName: true },
      orderBy: { mediaName: "asc" },
      take: 50,
    })
    .then((rows) => rows.map((r) => r.mediaName));

  // Deliberately unfiltered: a network mixes screen and totem resolutions, so
  // filtering by dimension here would hide legitimate creatives. Mismatches are
  // caught by creative validation (server/creative-check), which knows which
  // devices a booking actually reaches.
  const mediaAssets = await prisma.mediaAsset.findMany({ orderBy: { createdAt: "desc" } });
  const mediaOptions = mediaAssets.map((m) => ({
    id: m.id,
    label: `${m.filename} (${m.widthPx}x${m.heightPx}, ${m.durationSec} mp)`,
  }));

  const [calendar, capacity, dailySlots, allNetworksCapacity] = await Promise.all([
    getMonthCalendar(network.id, monthStart, monthEnd, network.slotCount),
    getCapacity(network.id, network.slotCount, monthStart, monthEnd),
    getDailyBroadcastList(network.id, selectedDate, network.slotCount),
    Promise.all(
      networks.map(async (n) => ({
        networkId: n.id,
        networkName: n.name,
        capacity: await getCapacity(n.id, n.slotCount, monthStart, monthEnd),
      })),
    ),
  ]);

  const bookings = await prisma.booking.findMany({
    where: { networkId: network.id },
    include: { client: true },
    orderBy: { startDate: "desc" },
    take: 500,
  });

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title={hu.nav.foglaltsag} description={`${network.name} — ${network.slotCount} slot × ${network.slotDurationSec} mp`} />
        {canEdit && (
          <NewBookingButton
            networkId={network.id}
            slotCount={network.slotCount}
            clients={clients}
            mediaNames={mediaNames}
            mediaAssets={mediaOptions}
          />
        )}
      </div>
      <NetworkMonthPicker networks={networks} selectedNetworkId={network.id} year={year} month0={month0} />

      <Tabs defaultValue="naptar" className="mt-4">
        <TabsList>
          <TabsTrigger value="naptar">Naptár</TabsTrigger>
          <TabsTrigger value="lista">Lista</TabsTrigger>
          <TabsTrigger value="kapacitas">Kapacitás</TabsTrigger>
          <TabsTrigger value="napi">Napi adáslista</TabsTrigger>
        </TabsList>

        <TabsContent value="naptar" className="pt-4">
          <SlotCalendar
            networkId={network.id}
            slotCount={network.slotCount}
            days={calendar.map((d) => ({
              date: toDateOnlyString(d.date),
              slots: d.slots,
            }))}
            clients={clients}
            mediaNames={mediaNames}
            mediaAssets={mediaOptions}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="lista" className="pt-4">
          <BookingsList
            bookings={bookings.map((b) => ({
              id: b.id,
              slotIndex: b.slotIndex,
              startDate: toDateOnlyString(b.startDate),
              endDate: toDateOnlyString(new Date(b.endDate.getTime() - 24 * 60 * 60 * 1000)),
              mediaName: b.mediaName,
              clientName: b.client.name,
              priceMinor: b.priceMinor,
              status: b.status,
              creativeCheckStatus: b.creativeCheckStatus,
            }))}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="kapacitas" className="space-y-4 pt-4">
          <CapacityView capacity={capacity} slotCount={network.slotCount} />
          <ConsolidatedCapacityTable rows={allNetworksCapacity} />
        </TabsContent>

        <TabsContent value="napi" className="pt-4">
          <DailyBroadcastList
            date={toDateOnlyString(selectedDate)}
            slots={dailySlots}
            networkId={network.id}
            year={year}
            month0={month0}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
