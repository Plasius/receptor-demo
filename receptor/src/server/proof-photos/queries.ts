import "server-only";
import { prisma } from "@/server/db/client";
import { addDays, budapestDay } from "@/lib/budapest-time";

export type ProofSite = {
  locationId: string;
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  photo: { id: string; takenAt: string; distanceM: number | null; uploadedBy: string | null } | null;
};

export type ProofCampaign = {
  id: string;
  title: string;
  clientName: string;
  startDate: string;
  /** Last day on air (the stored end is exclusive). */
  lastDay: string;
  sites: ProofSite[];
};

const include = {
  client: { select: { name: true } },
  screens: {
    select: { location: { select: { id: true, name: true, address: true, latitude: true, longitude: true } } },
  },
  proofPhotos: {
    select: { id: true, locationId: true, takenAt: true, distanceM: true, uploadedBy: { select: { name: true } } },
  },
} as const;

type Row = Awaited<ReturnType<typeof loadRows>>[number];

function loadRows(where: object) {
  return prisma.campaign.findMany({ where, include, orderBy: [{ startDate: "desc" }, { title: "asc" }] });
}

function toCampaign(c: Row): ProofCampaign {
  const byLocation = new Map(c.proofPhotos.map((p) => [p.locationId, p]));
  return {
    id: c.id,
    title: c.title,
    clientName: c.client.name,
    startDate: c.startDate.toISOString().slice(0, 10),
    lastDay: addDays(c.endDate, -1).toISOString().slice(0, 10),
    sites: c.screens
      .map(({ location: l }) => {
        const p = byLocation.get(l.id);
        return {
          locationId: l.id,
          name: l.name,
          // The full address is what the client recognises; the short name if it has none.
          address: l.address ?? l.name,
          lat: l.latitude,
          lng: l.longitude,
          photo: p
            ? { id: p.id, takenAt: p.takenAt.toISOString(), distanceM: p.distanceM, uploadedBy: p.uploadedBy?.name ?? null }
            : null,
        };
      })
      .sort((a, b) => a.address.localeCompare(b.address, "hu")),
  };
}

/**
 * Campaigns to photograph from the phone: our own (not partner) campaigns that
 * are on air today or start tomorrow, newest start first. Cancelled ones and
 * those ticked „Nem kell igazolókép” on Kampányok are left out.
 */
export async function listProofCampaigns(now = new Date()): Promise<ProofCampaign[]> {
  const today = budapestDay(now);
  const rows = await loadRows({
    partnerId: null,
    status: { not: "cancelled" },
    proofPhotosNotNeeded: false,
    startDate: { lte: addDays(today, 1) },
    endDate: { gt: today },
  });
  return rows.map(toCampaign);
}

/** One campaign with every screen and its photo, for the Kampányok dialog and the download. */
export async function getProofCampaign(campaignId: string): Promise<ProofCampaign | null> {
  const [row] = await loadRows({ id: campaignId, partnerId: null });
  return row ? toCampaign(row) : null;
}

/**
 * The newest photo of each site (any campaign), so the phone can show what the
 * site looks like before a photo is filed under it (a Zsálya tere shot was
 * filed under Cseresznye körút 77. on 2026-12-04).
 */
export async function latestPhotoBySite(locationIds: string[]): Promise<Record<string, string>> {
  if (locationIds.length === 0) return {};
  const rows = await prisma.campaignProofPhoto.findMany({
    where: { locationId: { in: locationIds } },
    orderBy: { takenAt: "desc" },
    select: { id: true, locationId: true },
  });
  const out: Record<string, string> = {};
  for (const r of rows) out[r.locationId] ??= r.id;
  return out;
}
