import "server-only";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { monthRange } from "@/lib/dates";
import { PLAY_LOG_RETENTION_DAYS, computeCampaignNetworkAggregates } from "@/server/signage/queries";
import { writeEvidencePack, evidencePackExists } from "@/server/signage/evidence-pack";

/**
 * Rolls raw hourly PlayLog rows into CampaignPlayAggregate.
 *
 * Runs daily over every month a late upload can still land in: play logs are
 * accepted up to PLAY_LOG_RETENTION_DAYS (60) late — a screen without Wi-Fi
 * plays pre-loaded loops for weeks and reports afterwards — so that is the
 * current month plus up to two before it.
 *
 * Once the previous month is closed, its evidence pack is written too — the
 * purge later refuses to delete any month without one, and producing it while
 * the raw rows are still present is the only moment that is possible.
 */
export async function runPlayLogAggregate(): Promise<void> {
  const now = new Date();
  const previous = monthRange(now.getUTCFullYear(), now.getUTCMonth() - 1);
  const oldestLate = new Date(now.getTime() - PLAY_LOG_RETENTION_DAYS * 24 * 3600_000);
  const periods = [];
  for (let back = 0; ; back++) {
    const period = monthRange(now.getUTCFullYear(), now.getUTCMonth() - back);
    periods.unshift(period);
    if (period.start <= oldestLate) break;
  }

  for (const period of periods) {
    const rows = await computeCampaignNetworkAggregates(period.start, period.end);

    for (const row of rows) {
      await prisma.campaignPlayAggregate.upsert({
        where: {
          campaignId_periodStart_networkId: {
            campaignId: row.campaignId,
            periodStart: period.start,
            networkId: row.networkId,
          },
        },
        update: {
          expectedPlayCount: row.expectedPlayCount,
          playCount: row.playCount,
          playedMs: row.playedMs,
          deliveryRatio: row.deliveryRatio,
          deviceCount: row.deviceCount,
          computedAt: now,
        },
        create: {
          campaignId: row.campaignId,
          periodStart: period.start,
          networkId: row.networkId,
          expectedPlayCount: row.expectedPlayCount,
          playCount: row.playCount,
          playedMs: row.playedMs,
          deliveryRatio: row.deliveryRatio,
          deviceCount: row.deviceCount,
          computedAt: now,
        },
      });
    }

    logger.info(
      { period: period.start.toISOString().slice(0, 7), rowCount: rows.length },
      "campaign play aggregates refreshed",
    );
  }

  // The previous month has closed by definition, so freeze its evidence now
  // rather than waiting until the raw rows are about to be purged.
  if (!evidencePackExists(previous.start)) {
    const pack = await writeEvidencePack(previous.start);
    logger.info(
      { period: previous.start.toISOString().slice(0, 7), path: pack.path, hourRowCount: pack.hourRowCount },
      "proof-of-play evidence pack written",
    );
  }
}
