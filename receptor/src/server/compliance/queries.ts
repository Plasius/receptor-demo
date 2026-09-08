import "server-only";
import { prisma } from "@/server/db/client";

export type AuditLogRow = {
  id: string;
  createdAt: Date;
  userName: string | null;
  action: string;
  entityType: string;
  entityId: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
};

/** REQ-M12-02: az audit napló megjelenítése — maga a napló már minden mutáló művelethez íródik, csak felülete hiányzott. Nincs szerkesztés/törlés action ezen a nézeten sem — a napló módosíthatatlan. */
export async function listAuditLog(limit = 300): Promise<AuditLogRow[]> {
  const rows = await prisma.auditLog.findMany({
    include: { user: true },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    userName: r.user?.name ?? null,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    field: r.field,
    oldValue: r.oldValue,
    newValue: r.newValue,
  }));
}

export type DataQualityException = {
  category: string;
  description: string;
  ownerName: string;
};

/**
 * REQ-M12-10: heti adatminőségi kontroll-jelentés. Élőben számolt lekérdezés
 * (nem tárolt, előre generált riport) — a heti kadenciát a felhasználó
 * munkarendje adja (hetente megnyitja az oldalt), nem egy külön ütemezett
 * snapshot; ez elkerüli egy felesleges tárolt state bevezetését ugyanahhoz
 * az adathoz, amit egyébként is élőben tartunk nyilván.
 */
export async function getDataQualityReport(): Promise<DataQualityException[]> {
  const defaultOwner = await prisma.user.findFirst({ where: { role: "admin", active: true }, orderBy: { createdAt: "asc" } });
  const ownerName = defaultOwner?.name ?? "Nincs felelős";
  const exceptions: DataQualityException[] = [];

  const contractsWithoutPdf = await prisma.frameworkContract.findMany({
    where: { signedPdfPath: null },
    include: { landlord: true },
  });
  for (const c of contractsWithoutPdf) {
    exceptions.push({
      category: "Keretszerződés aláírt PDF nélkül",
      description: `${c.landlord.name} — keretszerződés (${c.startDate.toISOString().slice(0, 10)})`,
      ownerName,
    });
  }

  const agreementsWithoutPdf = await prisma.locationAgreement.findMany({
    where: { signedPdfPath: null, OR: [{ validTo: null }, { validTo: { gt: new Date() } }] },
    include: { location: true },
  });
  for (const a of agreementsWithoutPdf) {
    exceptions.push({
      category: "Egyedi szerződés aláírt PDF nélkül",
      description: `${a.location.name} — egyedi szerződés`,
      ownerName,
    });
  }

  const activeLocationsWithoutAgreement = await prisma.location.findMany({
    where: { status: "active", agreements: { none: {} } },
  });
  for (const l of activeLocationsWithoutAgreement) {
    exceptions.push({ category: "Aktív helyszín egyedi szerződés nélkül", description: l.name, ownerName });
  }

  const unpublishedCampaigns = await prisma.campaign.findMany({
    where: { approvalStatus: "approved", status: { not: "closed" }, firstPublicationDate: null },
    include: { bookings: { where: { status: { not: "cancelled" } }, take: 1 } },
  });
  for (const c of unpublishedCampaigns) {
    if (c.bookings.length === 0) continue; // nincs mit közzétenni
    exceptions.push({
      category: "Jóváhagyott kampány közzétételi dátum nélkül",
      description: c.title,
      ownerName,
    });
  }

  const incompleteDevices = await prisma.device.findMany({
    where: { active: true, OR: [{ serialNumber: null }, { model: null }, { installDate: null }] },
  });
  for (const d of incompleteDevices) {
    exceptions.push({
      category: "Hiányos eszköz-törzsadat (\"árva\" eszköz — REQ-M2-01)",
      description: `${d.assetId} — hiányzik: sorozatszám/modell/telepítés dátuma`,
      ownerName,
    });
  }

  return exceptions;
}

export type AdTaxYearRow = {
  year: number;
  taxableRevenueMinor: number;
  filingDeadline: string | null;
  filingStatus: string;
};

/**
 * REQ-M8-01: reklámadó-nyilvántartás — az adóalap (közzétételi bevétel)
 * definíció szerint MEGEGYEZIK a bevételi könyveléssel (minden income
 * FinanceEntry az adott évben), tehát a "reconciles to the revenue ledger"
 * elfogadási kritérium eleve teljesül — nincs külön, párhuzamos nyilvántartás.
 */
export async function getAdvertisingTaxRegister(years: number[]): Promise<AdTaxYearRow[]> {
  const deadline = await prisma.deadline.findUnique({
    where: { entityType_entityId_kind: { entityType: "StatutoryObligation", entityId: "ad_tax", kind: "statutory_ad_tax" } },
  });

  return Promise.all(
    years.map(async (year) => {
      const result = await prisma.cashFlowEntry.aggregate({
        where: {
          month: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
          lineItem: { type: "income", active: true },
        },
        _sum: { amountMinor: true },
      });
      const isCurrentYearDeadline = deadline?.dueAt.getUTCFullYear() === year + 1;
      return {
        year,
        taxableRevenueMinor: result._sum.amountMinor ?? 0,
        filingDeadline: isCurrentYearDeadline && deadline ? deadline.dueAt.toISOString().slice(0, 10) : null,
        filingStatus: isCurrentYearDeadline && deadline?.resolvedAt ? "Bevallva" : "Nyitott",
      };
    }),
  );
}
