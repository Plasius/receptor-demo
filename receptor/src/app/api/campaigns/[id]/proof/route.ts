import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { readStoredFile } from "@/server/storage/adapter";

/** GET /api/campaigns/[id]/proof — the confirmation (proof-of-play) image sent to the client. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const campaign = await prisma.campaign.findUnique({ where: { id } });
  if (!campaign?.proofImagePath) return NextResponse.json({ error: "Nincs feltöltött visszaigazoló kép." }, { status: 404 });

  const bytes = await readStoredFile(campaign.proofImagePath);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": campaign.proofImageMime ?? "image/jpeg",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
    },
  });
}
