import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";
import { looksLikeJpeg, pendingScreenshotRequestId, SCREENSHOT_MAX_BYTES } from "@/server/signage/queries";

/**
 * POST /api/player/screenshot
 *
 * Answer to a `screenshot` command delivered in the heartbeat response. Raw
 * JPEG body, `X-Request-Id` echoing the command's requestId. Only the latest
 * screenshot per device is kept.
 *
 * Unsolicited uploads are refused: a device may only send what an operator
 * asked for, so a misbehaving player cannot fill the table.
 */
export async function POST(req: Request) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { device } = auth;

  const requestId = req.headers.get("x-request-id");
  if (!requestId) return NextResponse.json({ error: "Missing X-Request-Id header." }, { status: 422 });

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > SCREENSHOT_MAX_BYTES) {
    return NextResponse.json({ error: "Screenshot too large." }, { status: 413 });
  }

  const row = await prisma.device.findUnique({
    where: { id: device.id },
    select: { screenshotRequestId: true, screenshotRequestedAt: true },
  });
  if (!row || pendingScreenshotRequestId(row) !== requestId) {
    return NextResponse.json({ error: "No matching pending screenshot request." }, { status: 409 });
  }

  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length > SCREENSHOT_MAX_BYTES) {
    return NextResponse.json({ error: "Screenshot too large." }, { status: 413 });
  }
  if (!looksLikeJpeg(bytes)) {
    return NextResponse.json({ error: "Body is not a JPEG." }, { status: 422 });
  }

  const capturedAt = new Date();
  await prisma.deviceScreenshot.upsert({
    where: { deviceId: device.id },
    create: { deviceId: device.id, requestId, capturedAt, bytes },
    update: { requestId, capturedAt, bytes },
  });
  // Conditional so a newer request raised while this upload was in flight survives.
  await prisma.device.updateMany({
    where: { id: device.id, screenshotRequestId: requestId },
    data: { screenshotRequestId: null, screenshotRequestedAt: null },
  });

  return NextResponse.json({ capturedAt: capturedAt.toISOString() });
}
