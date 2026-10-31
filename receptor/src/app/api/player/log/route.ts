import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";
import { looksLikeGzip, pendingLogRequestId, PLAYER_LOG_MAX_BYTES, savePlayerLog } from "@/server/signage/player-log";

/**
 * POST /api/player/log
 *
 * Answer to an `uploadLog` command: raw gzip body, `X-Request-Id` echoing the
 * command's requestId. Unsolicited uploads are refused, as for screenshots.
 */
export async function POST(req: Request) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { device } = auth;

  const requestId = req.headers.get("x-request-id");
  if (!requestId) return NextResponse.json({ error: "Missing X-Request-Id header." }, { status: 422 });
  if (Number(req.headers.get("content-length") ?? 0) > PLAYER_LOG_MAX_BYTES) {
    return NextResponse.json({ error: "Log too large." }, { status: 413 });
  }

  const row = await prisma.device.findUnique({
    where: { id: device.id },
    select: { logRequestId: true, logRequestedAt: true },
  });
  if (!row || pendingLogRequestId(row) !== requestId) {
    return NextResponse.json({ error: "No matching pending log request." }, { status: 409 });
  }

  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length > PLAYER_LOG_MAX_BYTES) return NextResponse.json({ error: "Log too large." }, { status: 413 });
  if (!looksLikeGzip(bytes)) return NextResponse.json({ error: "Body is not gzip." }, { status: 422 });

  await savePlayerLog(device.id, bytes);
  const receivedAt = new Date();
  // Conditional so a newer request raised while this upload was in flight survives.
  await prisma.device.updateMany({
    where: { id: device.id, logRequestId: requestId },
    data: { logRequestId: null, logRequestedAt: null, lastLogAt: receivedAt },
  });
  return NextResponse.json({ receivedAt: receivedAt.toISOString() });
}
