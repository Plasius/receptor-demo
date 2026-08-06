import "server-only";
import { prisma } from "@/server/db/client";
import { daysBetween } from "@/lib/dates";

/**
 * Napi seprés: minden aktív keretszerződés hosszabbítási határidejéhez és
 * minden határozott idejű egyedi szerződés lejáratához felveszi/frissíti a
 * megfelelő Deadline-t, escalationTier-rel.
 *
 * REQ-M9-03 szövege ("180 nappal a lejárat előtt riaszt, havi, majd heti,
 * majd napi eszkalációval a 90 napos határidőig") nem ad pontos
 * tier-küszöböket — a lenti értelmezés szerint: a jelzés a
 * `extensionNoticeLeadDays` (alapból 180) napnál kezdődik (tier 1, "havi"
 * ütem), 90 napnál heti ütemre vált (tier 2), 30 napnál napi ütemre (tier 3).
 * Az `escalationTier` csak az UI-sürgősséget jelzi — email nincs a
 * rendszerben, a tényleges "havi/heti/napi" a kezelőn múlik, aki a
 * /hataridok listát/naptárat nézi.
 *
 * A Deadline `ownerUserId` NOT NULL (REQ-M9-02) — alapértelmezett felelős
 * hiányában (nincs admin) a sweep nem tud sort létrehozni, ezt logolja.
 */
export async function runDeadlineSweep(): Promise<void> {
  const defaultOwner = await prisma.user.findFirst({
    where: { role: "admin", active: true },
    orderBy: { createdAt: "asc" },
  });
  if (!defaultOwner) {
    throw new Error("Nincs aktív admin felhasználó — a határidő-motor nem tud felelőst kijelölni.");
  }

  const now = new Date();

  const contracts = await prisma.frameworkContract.findMany({
    where: { extensionCutoffDate: { not: null } },
  });
  for (const c of contracts) {
    if (!c.extensionCutoffDate) continue;
    const daysRemaining = daysBetween(now, c.extensionCutoffDate);
    if (daysRemaining > c.extensionNoticeLeadDays) continue; // még nem esedékes a figyelmeztetés

    const tier = daysRemaining <= 30 ? 3 : daysRemaining <= 90 ? 2 : 1;
    await prisma.deadline.upsert({
      where: {
        entityType_entityId_kind: { entityType: "FrameworkContract", entityId: c.id, kind: "framework_extension" },
      },
      update: { dueAt: c.extensionCutoffDate, escalationTier: tier, ownerUserId: defaultOwner.id },
      create: {
        entityType: "FrameworkContract",
        entityId: c.id,
        kind: "framework_extension",
        dueAt: c.extensionCutoffDate,
        ownerUserId: defaultOwner.id,
        escalationTier: tier,
      },
    });
  }

  const agreements = await prisma.locationAgreement.findMany({ where: { validTo: { not: null } } });
  for (const a of agreements) {
    if (!a.validTo) continue;
    const daysRemaining = daysBetween(now, a.validTo);
    if (daysRemaining > 90) continue;

    const tier = daysRemaining <= 14 ? 3 : daysRemaining <= 30 ? 2 : 1;
    await prisma.deadline.upsert({
      where: {
        entityType_entityId_kind: { entityType: "LocationAgreement", entityId: a.id, kind: "agreement_expiry" },
      },
      update: { dueAt: a.validTo, escalationTier: tier, ownerUserId: defaultOwner.id },
      create: {
        entityType: "LocationAgreement",
        entityId: a.id,
        kind: "agreement_expiry",
        dueAt: a.validTo,
        ownerUserId: defaultOwner.id,
        escalationTier: tier,
      },
    });
  }
}
