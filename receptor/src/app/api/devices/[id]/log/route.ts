import { requirePermission } from "@/server/auth/guard";
import { prisma } from "@/server/db/client";
import { readPlayerLog } from "@/server/signage/player-log";

/** GET /api/devices/<id>/log — the player's last uploaded log. Not for the read-only role: it can name site networks. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requirePermission("manageMasterData");
  const { id } = await params;
  const device = await prisma.device.findUnique({ where: { id }, select: { assetId: true } });
  const bytes = device ? await readPlayerLog(id) : null;
  if (!device || !bytes) return new Response("Nincs feltöltött napló.", { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${device.assetId}-player-log.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
