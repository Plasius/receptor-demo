import "server-only";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { monthRange } from "@/lib/dates";
import { getCampaignDeliveryForMonth, projectDelivery } from "@/server/signage/queries";

/**
 * Daily under-delivery check (FM-03).
 *
 * The 97% guarantee is monthly, so checking after month end is useless — the
 * shortfall is already contractual by then, and the remedy is a pro-rata fee
 * loss plus free make-good inventory. This projects month-end delivery from
 * the run rate so far and raises an alert while there is still time to react.
 *
 * The alert is a Deadline, reusing the existing engine so it appears in the
 * same list and calendar operators already watch. It deliberately does not
 * alter invoices or book make-good inventory: a human decides the remedy.
 */
export async function runDeliveryRunRateCheck(now: Date = new Date()): Promise<void> {
  const owner = await prisma.user.findFirst({
    where: { role: "admin", active: true },
    orderBy: { createdAt: "asc" },
  });
  if (!owner) throw new Error("No active admin user — the deadline engine cannot assign an owner.");

  const { start: monthStart, end: monthEnd } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
  const delivery = await getCampaignDeliveryForMonth(monthStart, monthEnd);

  for (const [campaignId, row] of delivery) {
    const projection = projectDelivery({
      campaignId,
      deliveredPlays: row.deliveredPlays,
      expectedPlays: row.expectedPlays,
      monthStart,
      monthEnd,
      now,
    });
    // null means too early in the month to project meaningfully, or nothing expected.
    if (!projection) continue;

    const existing = await prisma.deadline.findUnique({
      where: {
        entityType_entityId_kind: {
          entityType: "Campaign",
          entityId: campaignId,
          kind: "delivery_shortfall",
        },
      },
    });

    if (projection.belowGuarantee) {
      const notes =
        `Vetített hó végi teljesítés: ${(projection.projectedRatio * 100).toFixed(1)}% ` +
        `(${projection.deliveredPlays} / ${projection.expectedPlays} lejátszás, ` +
        `a hónap ${(projection.elapsedFraction * 100).toFixed(0)}%-a telt el).`;

      await prisma.deadline.upsert({
        where: {
          entityType_entityId_kind: { entityType: "Campaign", entityId: campaignId, kind: "delivery_shortfall" },
        },
        // Reopen if a previously resolved shortfall has come back.
        update: { dueAt: monthEnd, notes, ownerUserId: owner.id, resolvedAt: null, outcome: null },
        create: {
          entityType: "Campaign",
          entityId: campaignId,
          kind: "delivery_shortfall",
          dueAt: monthEnd,
          ownerUserId: owner.id,
          escalationTier: 3,
          notes,
        },
      });

      logger.warn({ campaignId, projectedRatio: projection.projectedRatio }, "campaign projected below delivery guarantee");
    } else if (existing && !existing.resolvedAt) {
      // Recovered on its own — close it out rather than leaving a stale alert.
      await prisma.deadline.update({
        where: { id: existing.id },
        data: {
          resolvedAt: now,
          outcome: `Helyreállt: vetített teljesítés ${(projection.projectedRatio * 100).toFixed(1)}%.`,
        },
      });
    }
  }
}
