import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { authenticateDevice } from "@/server/signage/player-auth";
import { playLogRequestSchema } from "@/server/signage/schemas";
import { checkHourStart } from "@/server/signage/queries";

/**
 * POST /api/player/playlog
 *
 * Proof-of-play upload, batched into completed UTC hours.
 *
 * Idempotency comes from the database, not from bookkeeping here: PlayLog
 * carries @@unique([deviceId, slotIndex, hourStart]) and this endpoint upserts
 * against it. A device that was offline for two days can replay its entire
 * buffer — and replay it again if the response is lost — and the counts land
 * exactly once. Re-submitting an hour overwrites it, so a device that later
 * corrects its own numbers wins; the device is the only witness to what
 * actually played.
 */
export async function POST(req: Request) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { device } = auth;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body." }, { status: 422 });
  }

  const parsed = playLogRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body.", issues: parsed.error.issues.map((i) => i.message) },
      { status: 422 },
    );
  }

  const now = new Date();
  const rejected: { index: number; reason: string }[] = [];
  let created = 0;
  let updated = 0;

  // Sequential on purpose: better-sqlite3 is a single synchronous connection,
  // so concurrent writes would only produce lock contention.
  for (const [index, entry] of parsed.data.entries.entries()) {
    const hourStart = new Date(entry.hourStart);

    const hourCheck = checkHourStart(hourStart, now);
    if (!hourCheck.ok) {
      rejected.push({ index, reason: hourCheck.reason });
      continue;
    }
    if (entry.slotIndex >= device.slotCount) {
      rejected.push({ index, reason: "slot_index_out_of_range" });
      continue;
    }

    // Campaign = booking: players send the id as `bookingId` (older builds) or
    // `campaignId`. An unknown id is tolerated rather than rejected: the
    // campaign may have been deleted since the device cached its playlist,
    // and the play still happened.
    let campaignId: string | null = null;
    const reportedId = entry.campaignId ?? entry.bookingId;
    if (reportedId) {
      const campaign = await prisma.campaign.findUnique({ where: { id: reportedId } });
      if (campaign && campaign.networkId === device.networkId) campaignId = campaign.id;
    }

    // Same tolerance as the campaign id above: a device can report a mediaAssetId
    // for an asset that was since replaced or deleted server-side (it only
    // knows what its own cached playlist told it). Trusting it unchecked
    // throws a foreign-key violation that fails the whole batch upload —
    // proof-of-play evidence for every other entry in the request, too.
    let mediaAssetId: string | null = null;
    if (entry.mediaAssetId) {
      const mediaAsset = await prisma.mediaAsset.findUnique({ where: { id: entry.mediaAssetId } });
      if (mediaAsset) mediaAssetId = mediaAsset.id;
      else {
        // The playlist's media id is a rendition's id when the screen got a
        // smaller copy; proof of play is recorded against the creative itself.
        const rendition = await prisma.mediaRendition.findUnique({ where: { id: entry.mediaAssetId } });
        if (rendition) mediaAssetId = rendition.mediaAssetId;
      }
    }

    const existing = await prisma.playLog.findUnique({
      where: {
        deviceId_slotIndex_hourStart: { deviceId: device.id, slotIndex: entry.slotIndex, hourStart },
      },
      select: { id: true },
    });

    const data = {
      networkId: device.networkId,
      campaignId,
      mediaAssetId,
      slotKind: entry.kind,
      externalRef: entry.externalRef ?? null,
      playCount: entry.playCount,
      playedMs: entry.playedMs,
      errorCount: entry.errorCount,
      reportedAt: now,
    };

    await prisma.playLog.upsert({
      where: {
        deviceId_slotIndex_hourStart: { deviceId: device.id, slotIndex: entry.slotIndex, hourStart },
      },
      update: data,
      create: { deviceId: device.id, slotIndex: entry.slotIndex, hourStart, ...data },
    });

    if (existing) updated += 1;
    else created += 1;
  }

  if (rejected.length > 0) {
    logger.warn({ deviceId: device.id, assetId: device.assetId, rejected }, "play-log entries rejected");
  }

  return NextResponse.json({ created, updated, rejected, serverTime: now.toISOString() });
}
