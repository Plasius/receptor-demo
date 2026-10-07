import "server-only";
import { max as dateMax, min as dateMin } from "date-fns";
import { prisma } from "@/server/db/client";
import { daysBetween } from "@/lib/dates";

/** A helyszín keretszerződése (és bérbeadója), ha van. */
export async function getLocationFramework(locationId: string) {
  const location = await prisma.location.findUnique({
    where: { id: locationId },
    include: { frameworkContract: { include: { landlord: true } } },
  });
  return location?.frameworkContract ?? null;
}

export type ProRatedRent = { amountMinor: number; activeDays: number; totalDaysInMonth: number };

/**
 * Egy adott hónapra eső, résznapokra arányosított bérleti díj — a
 * runRentAccrual (REQ-M7-05) és a landlord-kifizetési kör vázlatolása
 * (REQ-M7-14) közös számítási magja, hogy a két hely sose térjen el
 * egymástól. A díj a keretszerződés egységes havi díja; null, ha a helyszín
 * vagy a keretszerződés ebben a hónapban nem élt, vagy nincs díj megadva.
 */
export function computeProRatedRent(
  location: { openedAt: Date | null; closedAt: Date | null },
  framework: { defaultRentMinor: number | null; startDate: Date; endDate: Date | null },
  monthStart: Date,
  monthEnd: Date,
): ProRatedRent | null {
  const rentMinor = framework.defaultRentMinor;
  if (rentMinor === null || rentMinor === undefined) return null;

  const effectiveStart = dateMax([monthStart, location.openedAt ?? monthStart, framework.startDate]);
  const effectiveEnd = dateMin([monthEnd, location.closedAt ?? monthEnd, framework.endDate ?? monthEnd]);
  if (effectiveStart >= effectiveEnd) return null;

  const totalDaysInMonth = daysBetween(monthStart, monthEnd);
  const activeDays = daysBetween(effectiveStart, effectiveEnd);
  const amountMinor = activeDays >= totalDaysInMonth ? rentMinor : Math.round((rentMinor * activeDays) / totalDaysInMonth);
  return { amountMinor, activeDays, totalDaysInMonth };
}

export type LandlordPaymentLineDraft = { locationId: string; networkId: string; rentMinor: number };

/**
 * Egy bérbeadó egy hónapra eső kifizetési sorai — a keretszerződése alá
 * tartozó AKTÍV helyszínekre, ugyanazzal a számítással mint a
 * runRentAccrual, hogy a kifizetési kör összege mindig megegyezzen az
 * elhatárolt bérleti-díj-kiadással.
 */
export async function draftLandlordPaymentLines(
  landlordId: string,
  monthStart: Date,
  monthEnd: Date,
): Promise<LandlordPaymentLineDraft[]> {
  const locations = await prisma.location.findMany({
    where: { status: "active", frameworkContract: { landlordId } },
    include: { frameworkContract: true },
  });

  const lines: LandlordPaymentLineDraft[] = [];
  for (const location of locations) {
    const result = computeProRatedRent(location, location.frameworkContract!, monthStart, monthEnd);
    if (result === null) continue;
    lines.push({ locationId: location.id, networkId: location.networkId, rentMinor: result.amountMinor });
  }
  return lines;
}

export type LocationClosureCheck = { ok: true } | { ok: false; reason: string };

/** REQ-M1-07: egy helyszín csak akkor zárható le, ha a pótlólagos-helyszín igénye "opened" vagy "waived". */
export async function checkLocationClosure(locationId: string): Promise<LocationClosureCheck> {
  const location = await prisma.location.findUnique({ where: { id: locationId } });
  if (!location) return { ok: false, reason: "Nincs ilyen helyszín." };
  if (location.alternativeSiteClaimStatus === "none") {
    return {
      ok: false,
      reason: "A helyszín nem zárható le — előbb nyisson pótlólagos-helyszín igényt, vagy jelölje lemondottnak.",
    };
  }
  return { ok: true };
}

/** Egy bérbeadó "aktuális" keretszerződése: a legutóbb kezdődő, aminek endDate-je null vagy jövőbeli. */
export async function getActiveFrameworkContract(landlordId: string) {
  const now = new Date();
  return prisma.frameworkContract.findFirst({
    where: { landlordId, OR: [{ endDate: null }, { endDate: { gt: now } }] },
    orderBy: { startDate: "desc" },
  });
}

export type LandlordListRow = {
  id: string;
  name: string;
  taxId: string | null;
  activeContract: { id: string; defaultRentMinor: number | null } | null;
  locationCount: number;
};

/** Bérbeadók listája a keretszerződésükkel (havi díj) és az alá tartozó helyszínek számával. */
export async function listLandlords(): Promise<LandlordListRow[]> {
  const landlords = await prisma.landlord.findMany({
    orderBy: { name: "asc" },
    include: { frameworkContracts: { include: { _count: { select: { locations: true } } } } },
  });

  return landlords.map((l) => {
    const contract = l.frameworkContracts[0] ?? null;
    return {
      id: l.id,
      name: l.name,
      taxId: l.taxId,
      activeContract: contract ? { id: contract.id, defaultRentMinor: contract.defaultRentMinor } : null,
      locationCount: contract?._count.locations ?? 0,
    };
  });
}

export type DeadlineListRow = {
  id: string;
  entityType: string;
  entityId: string;
  kind: string;
  dueAt: Date;
  ownerName: string;
  escalationTier: number;
  resolvedAt: Date | null;
  outcome: string | null;
  notes: string | null;
};

/** Nyitott (és opcionálisan lezárt) határidők listája, esedékesség szerint. */
export async function listDeadlines(params: { includeResolved?: boolean } = {}): Promise<DeadlineListRow[]> {
  const rows = await prisma.deadline.findMany({
    where: params.includeResolved ? {} : { resolvedAt: null },
    include: { owner: true },
    orderBy: { dueAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entityType,
    entityId: r.entityId,
    kind: r.kind,
    dueAt: r.dueAt,
    ownerName: r.owner.name,
    escalationTier: r.escalationTier,
    resolvedAt: r.resolvedAt,
    outcome: r.outcome,
    notes: r.notes,
  }));
}
