import "server-only";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";

/**
 * Monthly proof-of-play evidence pack (FM-52).
 *
 * Raw PlayLog rows are purged after 60 days, so before that happens the month's
 * full hourly detail is frozen into a single content-hashed file. This is the
 * machine-readable record that keeps a dispute answerable after the raw rows
 * are gone; the client-facing PDF report is a separate, human-facing artefact.
 *
 * Written gzipped: a month of hourly rows across the fleet is on the order of
 * 13 MB as plain JSON and roughly a tenth of that compressed, which matters
 * because these files are kept indefinitely and land in every backup.
 */

const EXPORTS_DIR = path.join(process.env.STORAGE_ROOT ?? path.join(process.cwd(), "storage"), "exports");

export function evidencePackPath(monthStart: Date): string {
  const period = monthStart.toISOString().slice(0, 7);
  return path.join(EXPORTS_DIR, `proof-of-play-${period}.json.gz`);
}

export function evidencePackExists(monthStart: Date): boolean {
  return existsSync(evidencePackPath(monthStart));
}

export type EvidencePackResult = { path: string; contentHash: string; hourRowCount: number };

export async function writeEvidencePack(monthStart: Date): Promise<EvidencePackResult> {
  const { start, end } = monthRange(monthStart.getUTCFullYear(), monthStart.getUTCMonth());
  const period = start.toISOString().slice(0, 7);

  const [aggregates, playLogs] = await Promise.all([
    prisma.campaignPlayAggregate.findMany({
      where: { periodStart: start },
      include: { campaign: { include: { client: true } } },
    }),
    prisma.playLog.findMany({
      where: { hourStart: { gte: start, lt: end } },
      include: { device: { select: { assetId: true } } },
      orderBy: [{ hourStart: "asc" }, { slotIndex: "asc" }],
    }),
  ]);

  const body = {
    period,
    generatedAt: new Date().toISOString(),
    retentionNote:
      "Raw hourly play logs are purged 60 days after the fact. This file is the frozen evidence for the period.",
    campaigns: aggregates.map((a) => ({
      campaignId: a.campaignId,
      campaignTitle: a.campaign.title,
      clientName: a.campaign.client.name,
      networkId: a.networkId,
      expectedPlayCount: a.expectedPlayCount,
      playCount: a.playCount,
      playedMs: a.playedMs,
      deliveryRatio: a.deliveryRatio,
      deviceCount: a.deviceCount,
    })),
    plays: playLogs.map((p) => ({
      deviceAssetId: p.device.assetId,
      networkId: p.networkId,
      campaignId: p.campaignId,
      bookingId: p.bookingId,
      slotIndex: p.slotIndex,
      slotKind: p.slotKind,
      externalRef: p.externalRef,
      hourStart: p.hourStart.toISOString(),
      playCount: p.playCount,
      playedMs: p.playedMs,
      errorCount: p.errorCount,
    })),
  };

  // The hash covers the payload only, so it can be recomputed from the file's
  // own contents by anyone verifying it later.
  const payload = JSON.stringify(body);
  const contentHash = `sha256:${createHash("sha256").update(payload).digest("hex")}`;
  const document = JSON.stringify({ ...body, contentHash }, null, 2);

  await mkdir(EXPORTS_DIR, { recursive: true });
  const target = evidencePackPath(start);
  await writeFile(target, gzipSync(Buffer.from(document, "utf-8")));

  return { path: target, contentHash, hourRowCount: playLogs.length };
}
