import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { assetRegisterCsv } from "@/server/signage/anti-theft";

/** GET /api/devices/asset-register — every screen's identity for police / insurer (CSV). */
export async function GET() {
  const actor = await requirePermission("manageMasterData");
  const csv = await assetRegisterCsv();
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Export", entityId: "eszkoznyilvantartas" });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="eszkoznyilvantartas-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
