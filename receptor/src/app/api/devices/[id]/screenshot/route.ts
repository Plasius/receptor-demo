import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";

/**
 * GET /api/devices/[id]/screenshot
 *
 * Operator-facing view of the latest on-demand screenshot. Cookie-session
 * auth — the human counterpart of POST /api/player/screenshot. Any signed-in
 * user may view, same as the media preview; requesting a capture is gated by
 * manageMasterData in requestScreenshotAction.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }

  const { id } = await params;
  const shot = await prisma.deviceScreenshot.findUnique({ where: { deviceId: id } });
  if (!shot) return NextResponse.json({ error: "Még nincs képernyőkép." }, { status: 404 });

  return new NextResponse(new Uint8Array(shot.bytes), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" },
  });
}
