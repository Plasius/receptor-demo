import "server-only";
import { prisma } from "@/server/db/client";

/** Egy helyszín "aktuális" megállapodása: a legutóbb kezdődő, aminek validTo-ja null vagy még jövőbeli. */
export async function getActiveAgreement(locationId: string) {
  const now = new Date();
  return prisma.locationAgreement.findFirst({
    where: { locationId, OR: [{ validTo: null }, { validTo: { gt: now } }] },
    orderBy: { validFrom: "desc" },
    include: { frameworkContract: { include: { landlord: true } } },
  });
}

export type LocationActivationCheck = { ok: true } | { ok: false; missing: string[] };

/**
 * REQ-M1-01/M1-02: eldönti, hogy egy helyszín aktiválható-e — van-e
 * egyedi szerződése, és abban minden kötelező mező (bérleti díj, fizetési
 * mód, elhelyezés, átadás, bérbeadói kötelezettség, aláírt PDF) ki van-e
 * töltve. Tiszta, DB-olvasó függvény — az actions.ts wrapper hívja, ez
 * teszi tesztelhetővé a kaput a "use server" auth-réteg nélkül is.
 */
export async function checkLocationActivation(locationId: string): Promise<LocationActivationCheck> {
  const agreement = await getActiveAgreement(locationId);
  if (!agreement) return { ok: false, missing: ["egyedi szerződés"] };

  const missing: string[] = [];
  if (agreement.rentMinor === null) missing.push("bérleti díj");
  if (!agreement.paymentMethod) missing.push("fizetési mód");
  if (!agreement.placementDetails) missing.push("elhelyezési részletek");
  if (!agreement.handoverConditions) missing.push("átadási feltételek");
  if (!agreement.landlordMaintenanceDuties) missing.push("bérbeadói karbantartási kötelezettség");
  if (!agreement.signedPdfPath) missing.push("aláírt szerződés PDF");

  return missing.length > 0 ? { ok: false, missing } : { ok: true };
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
  activeContract: { id: string; extensionCutoffDate: Date | null } | null;
  locationCount: number;
};

/** Bérbeadók listája az aktuális keretszerződésükkel és a hozzájuk tartozó (aktív megállapodáson keresztül elért) helyszínek számával. */
export async function listLandlords(): Promise<LandlordListRow[]> {
  const landlords = await prisma.landlord.findMany({
    orderBy: { name: "asc" },
    include: {
      frameworkContracts: {
        include: { locationAgreements: { select: { locationId: true } } },
      },
    },
  });

  const now = new Date();
  return landlords.map((l) => {
    const active =
      l.frameworkContracts.find((c) => c.endDate === null || c.endDate > now) ??
      l.frameworkContracts[l.frameworkContracts.length - 1] ??
      null;
    const locationIds = new Set(l.frameworkContracts.flatMap((c) => c.locationAgreements.map((a) => a.locationId)));
    return {
      id: l.id,
      name: l.name,
      taxId: l.taxId,
      activeContract: active ? { id: active.id, extensionCutoffDate: active.extensionCutoffDate } : null,
      locationCount: locationIds.size,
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
