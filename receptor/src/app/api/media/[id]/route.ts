import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { streamMediaAsset } from "@/server/signage/media-stream";

/**
 * GET /api/media/[id]
 *
 * Operator-facing preview of a creative: what the media library plays in the
 * browser. Cookie-session auth, so this is the human counterpart of
 * /api/player/media/[id] — a player must never reach it, and an operator must
 * never need a device bearer token to look at a file they uploaded.
 *
 * Any signed-in user may view: the media library is gated at the page and
 * mutation level (manageMasterData), but seeing what is on air is exactly what
 * a viewer role is for.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }

  const { id } = await params;
  const asset = await prisma.mediaAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ error: "Nincs ilyen médiaelem." }, { status: 404 });

  return streamMediaAsset(req, asset);
}
