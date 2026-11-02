import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hu } from "@/lib/hu";
import { listCampaigns } from "@/server/campaign/queries";
import { getCampaignDelivery } from "@/server/signage/queries";
import { monthRange } from "@/lib/dates";
import { CampaignsList } from "./campaigns-list";
import { NewBookingButton } from "../foglaltsag/new-booking-button";
import { AvailabilityCheckButton } from "../foglaltsag/availability-check-button";
import { OccupancySection } from "../foglaltsag/occupancy-section";
import type { BookingFormContext, BookingFormValues } from "../foglaltsag/booking-form";
import { INFO_MEDIA_TYPE } from "@/server/info/config";

export default async function KampanyokPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const raw = await searchParams;
  const one = (k: string) => {
    const v = raw[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const tab = one("tab") === "foglaltsag" ? "foglaltsag" : "kampanyok";
  const canEdit = can(user.role, "manageCampaigns");

  // Delivery is measured against the calendar month because the 97% guarantee
  // is itself monthly (FM-03). getCampaignDelivery reads live PlayLog for the
  // current month and the persisted rollup for past ones, so the figures stay
  // correct after the 60-day raw-log purge.
  const now = new Date();
  const { start: monthStart, end: monthEnd } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
  const [campaigns, delivery, clients, networks, mediaAssets] = await Promise.all([
    listCampaigns(),
    getCampaignDelivery(monthStart, monthEnd, now),
    prisma.client.findMany({ orderBy: { name: "asc" } }),
    prisma.network.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { locations: { where: { status: { not: "closed" } } } } } },
    }),
    prisma.mediaAsset.findMany({ orderBy: { createdAt: "desc" } }),
  ]);

  // A campaign is created together with its booking (screens, period, creatives) —
  // the same form as on Foglaltság. The dialog has a network picker; it opens on
  // the network with the most screens (not the alphabetically first one — a new
  // partner network with no screens yet used to come up empty).
  const network = [...networks].sort((a, b) => b._count.locations - a._count.locations)[0] ?? null;
  const canBook = can(user.role, "manageBookings") && network !== null;
  const bookingCtx: BookingFormContext | null = network
    ? {
        networkId: network.id,
        networks: networks.map((n) => ({ id: n.id, name: n.name, screens: n._count.locations })),
        clients: clients.map((c) => ({ id: c.id, name: c.name, isAgency: c.isAgency })),
        mediaAssets: mediaAssets.map((m) => ({
          id: m.id,
          label:
            m.mediaType === INFO_MEDIA_TYPE
              ? `${m.filename} (élő infó képernyő)`
              : `${m.filename} (${m.widthPx}x${m.heightPx}, ${m.durationSec} mp)`,
        })),
      }
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={hu.nav.kampanyok}
          description="Egy kampány egyben a foglalása is: képernyők, időszak, kreatívok és díjak egy lépésben. A hirdetési díj legfeljebb egy hónapos kampánynál a teljes időszakra, hosszabbnál havonta szól; számlázás minden hónap elején, előre, a futó napokkal arányosan, lemondáskor a már lefutott napokra."
        />
        <div className="flex items-center gap-2">
          <a
            href="/api/spec/creative"
            target="_blank"
            rel="noopener"
            className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline"
          >
            Anyagleadási specifikáció (PDF)
          </a>
          {bookingCtx && <AvailabilityCheckButton ctx={bookingCtx} canBook={canBook} />}
          {canBook && bookingCtx && <NewBookingButton ctx={bookingCtx} />}
        </div>
      </div>
      <Tabs key={tab} defaultValue={tab} className="mt-4">
        <TabsList>
          <TabsTrigger value="kampanyok">{hu.nav.kampanyok}</TabsTrigger>
          <TabsTrigger value="foglaltsag">{hu.nav.foglaltsag}</TabsTrigger>
        </TabsList>

        <TabsContent value="kampanyok" className="pt-4">
          <CampaignsList
            campaigns={campaigns.map((c) => ({
              id: c.id,
              title: c.title,
              status: c.status,
              phase: c.phase,
              clientName: c.clientName,
              startDate: c.startDate.toISOString().slice(0, 10),
              // Shown as the last day on air (stored end is exclusive).
              endDate: new Date(c.endDate.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
              networkNames: c.networkNames,
              networkId: c.networkId,
              screenCount: c.screenCount,
              priceMinor: c.priceMinor,
              agencyFeeMinor: c.agencyFeeMinor,
              feeBasis: c.feeBasis,
              documentId: c.documentId,
              hasInvoices: c.hasInvoices,
              clientIsAgency: c.clientIsAgency,
              proofSentAt: c.proofSentAt ? c.proofSentAt.toISOString().slice(0, 10) : null,
              hasProofImage: c.hasProofImage,
              proofSites: c.proofSites,
              proofPhotosNotNeeded: c.proofPhotosNotNeeded,
              delivery: delivery.get(c.id) ?? null,
              edit: {
                id: c.id,
                networkId: c.networkId,
                locationIds: c.locationIds,
                startDate: c.startDate.toISOString().slice(0, 10),
                endDate: new Date(c.endDate.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
                clientId: c.clientId,
                mediaName: c.title,
                mediaAssetId: c.mediaAssetId ?? "",
                mediaSequence: c.mediaSequence,
                mediaRotationLoops: c.mediaRotationLoops,
                priceMinor: c.priceMinor,
                agencyFeeMinor: c.agencyFeeMinor,
                notes: c.notes ?? "",
                status: c.status as BookingFormValues["status"],
              },
            }))}
            bookingCtx={canBook ? bookingCtx : null}
            canEdit={canEdit}
            canPhotograph={can(user.role, "manageProofPhotos")}
            period={`${monthStart.getUTCFullYear()}-${String(monthStart.getUTCMonth() + 1).padStart(2, "0")}`}
          />
        </TabsContent>

        <TabsContent value="foglaltsag" className="pt-4">
          {bookingCtx && (
            <OccupancySection
              params={{ network: one("network"), screen: one("screen"), year: one("year"), month: one("month") }}
              ctx={bookingCtx}
              canEdit={canBook}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
