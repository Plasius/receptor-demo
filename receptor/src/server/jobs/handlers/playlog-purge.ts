import "server-only";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { monthRange } from "@/lib/dates";
import { findPurgeableMonths } from "@/server/signage/queries";
import { writeEvidencePack, evidencePackExists } from "@/server/signage/evidence-pack";

/**
 * Deletes raw hourly play logs past the 60-day retention horizon.
 *
 * Safety invariant: a month is never purged unless BOTH its monthly aggregate
 * and its evidence pack exist. Raw proof-of-play is the evidence behind
 * billing and the 97% guarantee, so it may only be destroyed once a durable
 * summary and a content-hashed export have taken its place. If either is
 * missing the month is skipped and an error is logged rather than the data
 * being quietly lost — the whole month is deleted in one transaction so a
 * failure part-way cannot leave a half-purged period.
 */
export async function runPlayLogPurge(): Promise<void> {
  const months = await findPurgeableMonths();
  if (months.length === 0) return;

  for (const monthStart of months) {
    const period = monthStart.toISOString().slice(0, 7);
    const { end: monthEnd } = monthRange(monthStart.getUTCFullYear(), monthStart.getUTCMonth());

    const aggregateCount = await prisma.campaignPlayAggregate.count({ where: { periodStart: monthStart } });
    const rowCount = await prisma.playLog.count({ where: { hourStart: { gte: monthStart, lt: monthEnd } } });

    // A month with plays but no aggregate means the rollup never ran; purging
    // would destroy the only record of it.
    if (aggregateCount === 0 && rowCount > 0) {
      logger.error({ period, rowCount }, "play-log purge skipped: no monthly aggregate exists for this period");
      continue;
    }

    // Last chance to freeze the detail — normally the aggregate job already
    // wrote this when the month closed.
    if (!evidencePackExists(monthStart)) {
      try {
        const pack = await writeEvidencePack(monthStart);
        logger.warn({ period, path: pack.path }, "evidence pack was missing at purge time and has been written now");
      } catch (e) {
        logger.error({ period, err: e instanceof Error ? e.message : String(e) }, "play-log purge skipped: evidence pack could not be written");
        continue;
      }
    }

    if (!evidencePackExists(monthStart)) {
      logger.error({ period }, "play-log purge skipped: evidence pack still missing after write attempt");
      continue;
    }

    const deleted = await prisma.playLog.deleteMany({ where: { hourStart: { gte: monthStart, lt: monthEnd } } });
    logger.info({ period, deleted: deleted.count }, "raw play logs purged past retention");
  }
}
