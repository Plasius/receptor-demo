/**
 * Demo fleet: makes the seeded screens behave like real Android players, through the real
 * player API (docs/player-api.md), so a fresh clone shows a live network instead of empty rows.
 *
 * For every active seeded screen except the last one (left offline on purpose) it:
 *   1. issues a single-use registration token (what an operator does on /lejatszok),
 *   2. POST /api/player/register  → device secret,
 *   3. POST /api/player/heartbeat → online, with health telemetry,
 *   4. GET  /api/player/playlist  → the booked slots,
 *   5. POST /api/player/playlog   → hourly proof of play since the campaign started (max. 14 days).
 *
 * Run against a dev server with the demo seed loaded:
 *   npm run dev            # in one terminal (port from .env, default 3000)
 *   npx tsx scripts/demo-fleet.ts http://localhost:3000
 *
 * Demo only: it refuses to run when NODE_ENV=production.
 */
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../src/generated/prisma/client";
import { randomBytes } from "node:crypto";

if (process.env.NODE_ENV === "production") throw new Error("demo-fleet is for local demos only");

const BASE = process.argv[2] ?? "http://localhost:3000";
const adapter = new PrismaBetterSqlite3({ url: process.env.DATABASE_URL ?? "file:./prisma/dev.db" });
const prisma = new PrismaClient({ adapter });
const HOUR = 3_600_000;

async function call(path: string, secret: string | null, body?: unknown) {
  const res = await fetch(`${BASE}/api/player/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function main() {
  const devices = await prisma.device.findMany({ where: { active: true }, orderBy: { assetId: "asc" } });
  const online = devices.slice(0, Math.max(1, devices.length - 1));

  for (const [i, device] of online.entries()) {
    const token = randomBytes(32).toString("base64url");
    await prisma.device.update({
      where: { id: device.id },
      data: { registrationToken: token, registrationTokenExpiresAt: new Date(Date.now() + HOUR), registrationTokenUsedAt: null, playerSecretHash: null, registeredAt: null },
    });

    const reg = await call("register", null, {
      registrationToken: token,
      hardware: { androidVersion: "11", manufacturer: "Demo", model: "Demo signage unit", appVersion: "0.2.150", screenWidthPx: 2160, screenHeightPx: 3840 },
    });
    const secret: string = reg.deviceSecret;

    const playlist = await call("playlist", secret);
    if (process.env.DEBUG_FLEET) console.log(JSON.stringify(playlist).slice(0, 700));
    await call("heartbeat", secret, {
      sentAt: new Date().toISOString(),
      appVersion: "0.2.150",
      playlistVersion: playlist.playlistVersion,
      uptimeSec: 86_400 * (3 + i),
      freeStorageBytes: (18 + i) * 1_000_000_000,
      totalStorageBytes: 32_000_000_000,
      freeMemoryBytes: 900_000_000,
      screenOn: true,
      networkType: i % 3 === 0 ? "wifi" : "cellular",
      lastPlaybackError: null,
      pendingPlayLogHours: 0,
      audioPercent: 0,
      brightnessPercent: 80,
    });

    // Hourly proof of play for every booked direct slot, from the campaign start (max. 14 days back).
    const entries: unknown[] = [];
    const thisHour = Math.floor(Date.now() / HOUR) * HOUR;
    for (const slot of playlist.slots ?? []) {
      if (slot.kind !== "direct" || !slot.campaignId || !slot.media) continue;
      const campaign = await prisma.campaign.findUnique({ where: { id: slot.campaignId } });
      const from = Math.max(thisHour - 14 * 24 * HOUR, campaign ? Math.ceil(campaign.startDate.getTime() / HOUR) * HOUR : thisHour);
      for (let h = from; h < thisHour; h += HOUR) {
        const missed = (h / HOUR + i) % 41 === 0 ? 3 : 0; // the odd short hour, as on a real screen
        const plays = playlist.loop.playsPerHourPerSlot - missed;
        entries.push({ hourStart: new Date(h).toISOString(), slotIndex: slot.slotIndex, campaignId: slot.campaignId, mediaAssetId: slot.media.id, playCount: plays, playedMs: plays * slot.durationSec * 1000, errorCount: missed ? 1 : 0 });
      }
    }
    for (let k = 0; k < entries.length; k += 500) await call("playlog", secret, { entries: entries.slice(k, k + 500) });

    console.log(`${device.assetId}: online, ${playlist.slots?.length ?? 0} slot(s), ${entries.length} play-log hours`);
  }
  console.log(`Left offline on purpose: ${devices.slice(online.length).map((d) => d.assetId).join(", ") || "none"}`);
}

main().finally(() => prisma.$disconnect());
