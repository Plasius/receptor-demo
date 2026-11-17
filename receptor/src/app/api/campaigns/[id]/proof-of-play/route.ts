import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { campaignProofData, ProofReportUnavailableError } from "@/server/signage/proof-report-data";
import { buildProofDocx } from "@/server/signage/proof-report-docx";
import { buildProofPdf } from "@/server/signage/proof-report-pdf";

/**
 * GET /api/campaigns/[id]/proof-of-play[?format=pdf] — the client proof-of-play document as Word
 * (default) or PDF (same report, same look), for the
 * whole campaign, broken down by site (stolen screens left out). Read-only roles may download
 * it, like the other reports.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let actor;
  try {
    actor = await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  try {
    const data = await campaignProofData(id);
    const pdf = new URL(req.url).searchParams.get("format") === "pdf";
    const body = pdf ? await buildProofPdf(data) : await buildProofDocx(data);
    await writeAuditLog({ userId: actor.id, action: "create", entityType: "Export", entityId: `lejatszasi-igazolas${pdf ? "-pdf" : ""}:${id}` });
    const name = `Lejatszasi_igazolas_${data.title}`.replace(/[^\p{L}\p{N}]+/gu, "_") + (pdf ? ".pdf" : ".docx");
    const ascii = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, "_");
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof ProofReportUnavailableError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
