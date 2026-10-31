import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { prisma } from "@/server/db/client";
import { buildXlsx, XLSX_MIME } from "@/server/export/xlsx";

/** GET /api/devices/player-types — every player's id and its device type (totem or screen), as Excel. */
export async function GET() {
  const actor = await requirePermission("viewAll");
  const devices = await prisma.device.findMany({ orderBy: { assetId: "asc" }, include: { deviceType: true } });
  const body = buildXlsx(
    "Lejátszók",
    [["Azonosító", "Típus"], ...devices.map((d) => [d.assetId, d.deviceType.name])],
    [18, 16],
  );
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
