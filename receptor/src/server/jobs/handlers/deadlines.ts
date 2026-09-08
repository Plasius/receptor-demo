import "server-only";
import { prisma } from "@/server/db/client";
import { daysBetween } from "@/lib/dates";
import { computeProofSentDueAt, computeAcceptanceDueAt, isAcceptanceAutoCloseDue } from "@/server/campaign/queries";
import { STATUTORY_DEADLINE_TYPES, computeStatutoryEscalationTier } from "@/server/compliance/statutory";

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
 * /dashboard Határidők fülének listáját/naptárát nézi.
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

  await sweepProofOfPlayDeadlines(defaultOwner.id, now);
  await sweepStatutoryDeadlines(defaultOwner.id, now);
}

/**
 * REQ-M8-06: hatósági határidők — mindegyik típusra egyetlen, folyamatosan
 * a következő esedékességre "gördülő" Deadline sor. Csak akkor mozdul
 * tovább a következő periódusra, ha a jelenlegi már lejárt — így a
 * felhasználó a jelenlegi perióduson belül szabadon lezárhatja
 * (resolveDeadlineAction), anélkül hogy a sweep felülírná.
 */
async function sweepStatutoryDeadlines(defaultOwnerId: string, now: Date): Promise<void> {
  for (const type of STATUTORY_DEADLINE_TYPES) {
    const existing = await prisma.deadline.findUnique({
      where: { entityType_entityId_kind: { entityType: "StatutoryObligation", entityId: type.entityId, kind: type.kind } },
    });
    if (existing && existing.dueAt >= now) continue;

    const dueAt = type.nextDueAt(now);
    const escalationTier = computeStatutoryEscalationTier(dueAt, now);
    await prisma.deadline.upsert({
      where: { entityType_entityId_kind: { entityType: "StatutoryObligation", entityId: type.entityId, kind: type.kind } },
      update: { dueAt, escalationTier, ownerUserId: defaultOwnerId, resolvedAt: null, outcome: null },
      create: {
        entityType: "StatutoryObligation",
        entityId: type.entityId,
        kind: type.kind,
        dueAt,
        ownerUserId: defaultOwnerId,
        escalationTier,
      },
    });
  }
}

/**
 * Proof-of-play emlékeztetők (a user döntése szerint pontosan ez a két
 * tétel, semmi több — a proof-of-play tényleges bizonyítéka a CMS-ben van):
 * 1) igazoló kép elküldésének 48 órás határideje a közzététel után;
 * 2) az ügyfél 2 munkanapos elfogadási ablaka az elküldés után, aminek
 *    lejártakor — ha nem érkezett kifejezett elfogadás/kifogás — a kampány
 *    automatikusan "accepted"-re zárul.
 * Mindkét Deadline entityType="Campaign"-ként jelenik meg a /dashboard
 * Határidők fülének listáján és naptárában, ugyanabban a felületben mint
 * a szerződéses határidők.
 */
async function sweepProofOfPlayDeadlines(defaultOwnerId: string, now: Date): Promise<void> {
  const campaigns = await prisma.campaign.findMany({
    where: { OR: [{ firstPublicationDate: { not: null } }, { proofSentAt: { not: null } }] },
  });

  for (const c of campaigns) {
    if (c.firstPublicationDate && !c.proofSentAt) {
      const dueAt = computeProofSentDueAt(c.firstPublicationDate);
      await prisma.deadline.upsert({
        where: { entityType_entityId_kind: { entityType: "Campaign", entityId: c.id, kind: "proof_sent" } },
        update: { dueAt, ownerUserId: defaultOwnerId },
        create: { entityType: "Campaign", entityId: c.id, kind: "proof_sent", dueAt, ownerUserId: defaultOwnerId },
      });
    }

    if (c.proofSentAt) {
      // Az igazoló kép elment — ha még nyitva volt, a "proof_sent" határidő teljesült.
      await prisma.deadline.updateMany({
        where: { entityType: "Campaign", entityId: c.id, kind: "proof_sent", resolvedAt: null },
        data: { resolvedAt: now, outcome: "Elküldve." },
      });

      if (c.acceptanceStatus === "pending") {
        const dueAt = computeAcceptanceDueAt(c.proofSentAt);
        await prisma.deadline.upsert({
          where: { entityType_entityId_kind: { entityType: "Campaign", entityId: c.id, kind: "proof_acceptance" } },
          update: { dueAt, ownerUserId: defaultOwnerId },
          create: {
            entityType: "Campaign",
            entityId: c.id,
            kind: "proof_acceptance",
            dueAt,
            ownerUserId: defaultOwnerId,
          },
        });

        if (isAcceptanceAutoCloseDue(c.proofSentAt, now)) {
          await prisma.campaign.update({ where: { id: c.id }, data: { acceptanceStatus: "accepted" } });
          await prisma.deadline.updateMany({
            where: { entityType: "Campaign", entityId: c.id, kind: "proof_acceptance", resolvedAt: null },
            data: { resolvedAt: now, outcome: "Automatikusan elfogadva (határidő lejárt, nem érkezett kifogás)." },
          });
        }
      }
    }
  }
}
