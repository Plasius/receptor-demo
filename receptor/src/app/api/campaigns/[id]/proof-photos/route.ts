import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { exportFile } from "@/server/proof-photos/exports";

/**
 * GET /api/campaigns/[id]/proof-photos — every igazolókép of a campaign as one
 * ZIP with a single folder Client_Campaign/, each photo named
 * Client_Campaign_Address_Date.jpg, ready to send to the client. Served from
 * the pre-built copy when it is still current (server/proof-photos/exports.ts).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const file = await exportFile(id, "zip");
  if ("error" in file) return NextResponse.json({ error: file.error }, { status: 404 });

  await writeAuditLog({ userId: user.id, action: "create", entityType: "Export", entityId: `igazolokepek-${id}` });
  return new NextResponse(new Uint8Array(file.buffer), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(file.buffer.length),
      "Content-Disposition": `attachment; filename="igazolokepek.zip"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
