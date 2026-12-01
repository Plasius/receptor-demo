import "server-only";
import { prisma } from "@/server/db/client";
import { budapestDayStart } from "@/lib/budapest-time";
import { computePlaysPerHourPerSlot, deliveredFromSums, PLAY_LOG_RETENTION_DAYS } from "@/server/signage/queries";

/**
 * Figures for the client proof-of-play document (Kampányok → „Lejátszási igazolás (Word)”,
 * user 2026-11-17): the whole campaign, broken down by site.
 *
 * - Window: the campaign's Budapest days, from 00:00 of the first day to 24:00 of the last,
 *   or up to the start of the current hour while it is still running.
 * - Delivered = successful plays only (playCount − errorCount), from the hourly play logs.
 * - Committed minimum per screen = the full-loop rate (e.g. 6 × 10 s → 60 / hour = 1 440 / day)
 *   × the hours in the window. A shorter loop (fewer slots booked) plays more often, so a
 *   site can be above 100 %.
 * - A screen marked stolen gets no minimum and no number; its good plays from before the theft
 *   are listed in a row of their own at the end and count in the total, but it is not a site
 *   in the „Helyszín” count (user, 2026-11-17: the Pipacs utca screen in Novastream
 *   november). A stolen screen with no plays in the window is left out.
 * - A screen registered after the window started gets a note; its minimum still covers the
 *   whole window, so the shortfall is visible.
 */

const HOUR = 3_600_000;

export class ProofReportUnavailableError extends Error {}

export type ProofSiteRow = {
  listNumber: number | null;
  assetId: string;
  address: string;
  district: string | null;
  expected: number;
  delivered: number;
  failed: number;
  startedLate: Date | null;
  /** Marked stolen: plays only, no minimum, no row number. */
  stolen: boolean;
  /**
   * Played the campaign but is no longer on it (on it briefly, e.g. NORDMARKT on Kankalin for ~40 min
   * on 25 Nov): its plays are shown, with no minimum and no number, like a stolen screen.
   */
  offCampaign: boolean;
  /** stolen || offCampaign: no minimum, no row number, not counted as a site. */
  noMinimum: boolean;
};

export type ProofReportData = {
  campaignId: string;
  title: string;
  clientName: string;
  clientIsAgency: boolean;
  networkName: string;
  slotCount: number;
  slotDurationSec: number;
  firstDay: Date;
  lastDay: Date;
  windowStart: Date;
  windowEnd: Date;
  running: boolean;
  days: number;
  minPerDay: number;
  /** Whole campaign, also while it runs (user, 2026-11-23: show the full commitment and the pace). */
  campaignDays: number;
  /** Share of the campaign's hours already in the window (1 once it is over). */
  elapsedShare: number;
  /** Committed minimum for the whole campaign on the listed (not stolen) screens. */
  totalExpected: number;
  sites: ProofSiteRow[];
  expected: number;
  delivered: number;
  failed: number;
  notes: string | null;
};

/**
 * "1011 Budapest, Alma utca 1." → { street: "Alma utca 1.", district: "1011" }. The street is
 * written the way the client report shows it (user, 2026-11-17): a second address in brackets
 * („Rozmaring utca 1 (Szegfű út 38)”) is dropped, a house number gets its closing dot
 * („Orgona u. 100” → „Orgona u. 100.”); other brackets („(aluljáró)”) stay.
 */
export function splitAddress(address: string): { street: string; district: string | null } {
  const m = /^(\d{4})\s+Budapest,\s*(.+)$/.exec(address.trim());
  const raw = m ? m[2] : address.trim();
  const street = raw.replace(/\s*\([^)]*\d[^)]*\)\s*$/, "").trim().replace(/(\d[a-zA-Z]?)$/, "$1.");
  return { street, district: m ? m[1] : null };
}

export async function campaignProofData(campaignId: string, now: Date = new Date()): Promise<ProofReportData> {
  const c = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { client: true, network: true, screens: { select: { locationId: true } } },
  });
  if (!c) throw new ProofReportUnavailableError("Nincs ilyen kampány.");

  const windowStart = budapestDayStart(c.startDate);
  const campaignEnd = budapestDayStart(c.endDate);
  const thisHour = new Date(Math.floor(now.getTime() / HOUR) * HOUR);
  const windowEnd = campaignEnd < thisHour ? campaignEnd : thisHour;
  if (windowEnd <= windowStart) throw new ProofReportUnavailableError("A kampány még nem kezdődött el.");
  const retentionStart = new Date(now.getTime() - PLAY_LOG_RETENTION_DAYS * 24 * HOUR);
  if (windowStart < retentionStart) {
    throw new ProofReportUnavailableError("A kampány nyers lejátszási naplói már törlődtek (60 nap), helyszínenkénti bontás nem készíthető.");
  }

  const logs = await prisma.playLog.groupBy({
    by: ["deviceId"],
    where: { campaignId, hourStart: { gte: windowStart, lt: windowEnd } },
    _sum: { playCount: true, errorCount: true },
  });
  const byDevice = new Map(logs.map((l) => [l.deviceId, l._sum]));
  const locationIds = new Set(c.screens.map((s) => s.locationId));

  const devices = await prisma.device.findMany({
    where: {
      OR: [{ locationId: { in: [...locationIds] }, active: true, theftReportedAt: null }, { id: { in: [...byDevice.keys()] } }],
    },
    include: { location: true },
  });

  const hours = (windowEnd.getTime() - windowStart.getTime()) / HOUR;
  const perHour = computePlaysPerHourPerSlot(c.network.slotCount, c.network.slotDurationSec);
  const expected = Math.round(perHour * hours);
  const campaignHours = (campaignEnd.getTime() - windowStart.getTime()) / HOUR;

  const sites: ProofSiteRow[] = devices
    .filter((d) => !d.theftReportedAt || byDevice.has(d.id))
    .map((d) => {
      const stolen = d.theftReportedAt !== null;
      const offCampaign = !stolen && !locationIds.has(d.locationId);
      const noMinimum = stolen || offCampaign;
      const sum = byDevice.get(d.id) ?? { playCount: 0, errorCount: 0 };
      const { street, district } = splitAddress(d.location.address || d.location.name);
      return {
        listNumber: d.listNumber,
        assetId: d.assetId,
        address: street,
        district,
        expected: noMinimum ? 0 : expected,
        delivered: deliveredFromSums(sum).plays,
        failed: sum.errorCount ?? 0,
        startedLate: d.registeredAt && d.registeredAt > windowStart ? d.registeredAt : null,
        stolen,
        offCampaign,
        noMinimum,
      };
    })
    .sort((a, b) => Number(a.noMinimum) - Number(b.noMinimum) || (a.listNumber ?? 9999) - (b.listNumber ?? 9999) || a.assetId.localeCompare(b.assetId));

  const firstDay = new Date(Date.UTC(c.startDate.getUTCFullYear(), c.startDate.getUTCMonth(), c.startDate.getUTCDate()));
  const lastDay = new Date(c.endDate.getTime() - 24 * HOUR);
  return {
    campaignId: c.id,
    title: c.title,
    clientName: c.client.name,
    clientIsAgency: c.client.isAgency,
    networkName: c.network.name,
    slotCount: c.network.slotCount,
    slotDurationSec: c.network.slotDurationSec,
    firstDay,
    lastDay,
    windowStart,
    windowEnd,
    running: windowEnd < campaignEnd,
    days: Math.round(hours / 24),
    minPerDay: Math.round(perHour * 24),
    campaignDays: Math.round(campaignHours / 24),
    elapsedShare: campaignHours > 0 ? hours / campaignHours : 1,
    totalExpected: sites.filter((s) => !s.noMinimum).length * Math.round(perHour * campaignHours),
    sites,
    expected: sites.reduce((s, r) => s + r.expected, 0),
    delivered: sites.reduce((s, r) => s + r.delivered, 0),
    failed: sites.reduce((s, r) => s + r.failed, 0),
    notes: c.notes,
  };
}
