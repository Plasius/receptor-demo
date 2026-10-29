import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { ipHistoryCsv } from "@/server/signage/anti-theft";

/** GET /api/devices/<id>/ip-history — one screen's IP history for the police (CSV). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await requirePermission("manageMasterData");
  const { id } = await ctx.params;
  const result = await ipHistoryCsv(id);
  if (!result) return new Response("Nincs ilyen eszköz.", { status: 404 });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Export", entityId: `ip-elozmeny:${result.assetId}` });
  return new Response(result.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ip-elozmeny-${result.assetId}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
