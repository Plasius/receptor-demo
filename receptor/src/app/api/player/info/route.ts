import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";
import { recordDeviceBandwidth } from "@/server/signage/queries";
import { buildInfoFeed } from "@/server/info/feed";

/**
 * GET /api/player/info
 *
 * Live data for the info-screen template (date + name day, weather, air
 * quality, next BKK departures near this screen). Small JSON, served from
 * Receptor's central cache — players never call the providers directly.
 * Fetched by the player only while its loop contains an info slot, at most
 * every `refreshAfterSec`; it keeps showing the last good feed when offline.
 */
export async function GET(req: Request) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const location = await prisma.location.findUnique({
    where: { id: auth.device.locationId },
    select: { latitude: true, longitude: true },
  });
  const feed = await buildInfoFeed(location ?? { latitude: null, longitude: null });

  const body = JSON.stringify(feed);
  await recordDeviceBandwidth(auth.device.id, Buffer.byteLength(body));
  return new NextResponse(body, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
