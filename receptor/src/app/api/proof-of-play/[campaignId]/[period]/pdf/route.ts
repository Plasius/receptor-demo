import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { generateProofOfPlayReport, ProofOfPlayNotAvailableError } from "@/server/signage/pop-report";

/**
 * GET /api/proof-of-play/[campaignId]/[period]/pdf
 *
 * Human-facing proof-of-play report for one campaign and month (period as
 * YYYY-MM). Mirrors the existing invoice PDF route: cookie-session auth, so
 * this is an operator route — never a player route, which uses bearer tokens.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ campaignId: string; period: string }> },
) {
  try {
    await requirePermission("manageCampaigns");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }

  const { campaignId, period } = await params;

  try {
    const report = await generateProofOfPlayReport(campaignId, period);
    return new NextResponse(new Uint8Array(report.buffer), {
      headers: {
        "Content-Type": "application/pdf",
        // RFC 5987: ASCII fallback plus the real UTF-8 name, otherwise a
        // Hungarian client name arrives as mojibake in the download dialog.
        "Content-Disposition":
          `inline; filename="${report.asciiFilename}"; ` +
          `filename*=UTF-8''${encodeURIComponent(report.filename)}`,
        // Never cached: a running month's report is computed live and changes
        // every hour, and even a closed month's can be recomputed by the daily job.
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof ProofOfPlayNotAvailableError) {
      return NextResponse.json({ error: e.message }, { status: 404 });
    }
    throw e;
  }
}
