import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";
import { streamMediaAsset } from "@/server/signage/media-stream";

/**
 * GET /api/player/media/[id]
 *
 * Serves a creative from local disk to a registered Android player. The byte
 * transport (streaming, Range, ETag) is shared with the operator preview route
 * in server/signage/media-stream.ts; what differs here is the authentication.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const asset = await prisma.mediaAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ error: "Unknown media asset." }, { status: 404 });

  return streamMediaAsset(req, asset);
}
