import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/guard";
import { generateCreativeSpecPdf } from "@/server/orders/creative-spec-pdf";

/** GET /api/spec/creative — the creative delivery spec (anyagleadási specifikáció) PDF to send to clients. */
export async function GET() {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "Nincs bejelentkezve." }, { status: 401 });
  }
  const pdf = await generateCreativeSpecPdf();
  return new NextResponse(new Uint8Array(pdf.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdf.asciiFilename}"; filename*=UTF-8''${encodeURIComponent(pdf.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
