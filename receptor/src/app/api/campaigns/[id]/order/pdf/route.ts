import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { generateOrderPdf, OrderNotAvailableError } from "@/server/orders/order-pdf";

/**
 * GET /api/campaigns/[id]/order/pdf
 *
 * The campaign's order form (megrendelő), generated from its current data —
 * download, send to the client, get it back signed (uploaded on Kampányok).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("manageCampaigns");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  try {
    const pdf = await generateOrderPdf(id);
    return new NextResponse(new Uint8Array(pdf.buffer), {
      headers: {
        "Content-Type": "application/pdf",
        // RFC 5987: ASCII fallback plus the real UTF-8 name.
        "Content-Disposition":
          `inline; filename="${pdf.asciiFilename}"; filename*=UTF-8''${encodeURIComponent(pdf.filename)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof OrderNotAvailableError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
