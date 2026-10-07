import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { readStoredFile } from "@/server/storage/adapter";

/** GET /api/campaigns/[id]/order/signed — the signed order kept on the campaign. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("manageCampaigns");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const campaign = await prisma.campaign.findUnique({ where: { id }, include: { document: true } });
  if (!campaign?.document) return NextResponse.json({ error: "Nincs feltöltött aláírt megrendelő." }, { status: 404 });

  const doc = campaign.document;
  const bytes = await readStoredFile(doc.storagePath);
  const ascii = doc.filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "");
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
