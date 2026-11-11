import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { buildXlsx, XLSX_MIME } from "@/server/export/xlsx";
import { playerExportRows } from "@/server/signage/queries";

/** GET /api/devices/player-types — every player's id, address, device type (totem or screen), site coordinates and the device type's display surface size, as Excel. */
export async function GET() {
  const actor = await requirePermission("viewAll");
  const body = buildXlsx("Lejátszók", await playerExportRows(), [9, 18, 46, 14, 10, 30, 26, 26]);
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Export", entityId: "lejatszo-tipusok" });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="lejatszok-tipusok-${day}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
