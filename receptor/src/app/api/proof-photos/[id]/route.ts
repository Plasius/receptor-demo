import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { readProofPhoto } from "@/server/proof-photos/drive";

/** GET /api/proof-photos/[id] — one igazolókép, for signed-in CMS users. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const photo = await prisma.campaignProofPhoto.findUnique({ where: { id } });
  if (!photo) return NextResponse.json({ error: "Nincs ilyen kép." }, { status: 404 });
  const bytes = await readProofPhoto(photo);
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "Content-Type": photo.mime, "Content-Disposition": "inline", "Cache-Control": "private, max-age=3600" },
  });
}
