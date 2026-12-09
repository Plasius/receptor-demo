import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { exportStatus, EXPORT_KINDS, type ExportKind } from "@/server/proof-photos/exports";

/**
 * GET /api/campaigns/[id]/proof-photos/status?kind=zip|pptx — whether the ZIP or
 * the deck is ready to download; starts building it when it is not. The
 * Kampányok buttons poll this to show „N/M kép”.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const kind = new URL(req.url).searchParams.get("kind") as ExportKind;
  if (!EXPORT_KINDS.includes(kind)) return NextResponse.json({ error: "Ismeretlen fájltípus." }, { status: 400 });
  return NextResponse.json(await exportStatus(id, kind), { headers: { "Cache-Control": "no-store" } });
}
