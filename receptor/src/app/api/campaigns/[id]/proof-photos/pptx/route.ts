import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { exportFile } from "@/server/proof-photos/exports";

/**
 * GET /api/campaigns/[id]/proof-photos/pptx — the client's igazoló deck (cover + two site photos per page).
 * Served from the pre-built copy when it is still current (server/proof-photos/exports.ts).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const deck = await exportFile(id, "pptx");
  if ("error" in deck) return NextResponse.json({ error: deck.error }, { status: 404 });

  await writeAuditLog({ userId: user.id, action: "create", entityType: "Export", entityId: `igazolo-ppt-${id}` });
  const ascii = deck.filename.normalize("NFD").replace(/[^\x20-\x7e]/g, "");
  return new NextResponse(new Uint8Array(deck.buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Length": String(deck.buffer.length),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(deck.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
