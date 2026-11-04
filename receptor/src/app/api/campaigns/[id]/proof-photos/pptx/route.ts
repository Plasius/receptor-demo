import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { buildProofDeck } from "@/server/proof-photos/pptx";

/** GET /api/campaigns/[id]/proof-photos/pptx — the client's igazoló deck (cover + two site photos per page). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const deck = await buildProofDeck(id);
  if (!deck) return NextResponse.json({ error: "Nincs ilyen kampány." }, { status: 404 });

  await writeAuditLog({ userId: user.id, action: "create", entityType: "Export", entityId: `igazolo-ppt-${id}` });
  const ascii = deck.filename.normalize("NFD").replace(/[^\x20-\x7e]/g, "");
  return new NextResponse(new Uint8Array(deck.buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(deck.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
