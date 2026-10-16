import "server-only";
import { prisma } from "@/server/db/client";
import { STATUTORY_DEADLINE_TYPES, computeStatutoryEscalationTier } from "@/server/compliance/statutory";

/**
 * Napi seprés: a hatósági határidők. (Szerződéses határidők és a kampányok
 * proof-of-play emlékeztetői megszűntek: a visszaigazoló kép elküldése
 * egyszerű dátumrögzítés a kampányon.)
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

