import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";
import { streamMediaAsset } from "@/server/signage/media-stream";
import { recordDeviceBandwidth } from "@/server/signage/queries";

/**
 * GET /api/player/media/[id]
 *
 * Serves a creative from local disk to a registered Android player. The byte
 * transport (streaming, Range, ETag) is shared with the operator preview route
 * in server/signage/media-stream.ts; what differs here is the authentication
 * and that a served (non-304) response counts against the device's bandwidth
 * usage — the diagnostic the Lejátszók list shows per device.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  // A playlist names either a master or one of its renditions (per-screen copies).
  const asset =
    (await prisma.mediaAsset.findUnique({ where: { id } })) ??
    (await prisma.mediaRendition.findUnique({ where: { id } }));
  if (!asset) return NextResponse.json({ error: "Unknown media asset." }, { status: 404 });

  const response = await streamMediaAsset(req, asset);
  const contentLength = response.headers.get("content-length");
  if (contentLength && response.status !== 304) {
    await recordDeviceBandwidth(auth.device.id, Number(contentLength));
  }
  return response;
}
