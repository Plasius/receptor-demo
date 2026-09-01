import "server-only";
import { createHash } from "node:crypto";
import path from "node:path";
import PDFDocument from "pdfkit";
import { prisma } from "@/server/db/client";
import { monthRange, formatDate } from "@/lib/dates";
import { computeDeliveryRatio, DELIVERY_GUARANTEE_RATIO } from "@/server/signage/queries";

/**
 * Client-facing proof-of-play report (REQ-M6 / FM-52).
 *
 * This is the document sent to an advertiser and the one a dispute is argued
 * from, so it is deliberately separate from the machine-readable evidence pack
 * written at month close: that file exists to keep the system's own record
 * intact past the 60-day purge, this one exists to be read by a person.
 *
 * Both derive from the same persisted aggregates, and this report carries a
 * content hash so a client can confirm the copy they hold matches ours.
 *
 * Font: DejaVu Sans is embedded rather than using PDF's built-in Helvetica.
 * The standard fonts encode WinAnsi/CP1252, which lacks Hungarian's ő (U+0151)
 * and ű (U+0171) — with Helvetica, "időszak" renders as mojibake. Verified
 * with a pdftotext round-trip.
 */

const FONT_DIR = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
const FONT_REGULAR = path.join(FONT_DIR, "DejaVuSans.ttf");
const FONT_BOLD = path.join(FONT_DIR, "DejaVuSans-Bold.ttf");

export type ProofOfPlayReport = {
  buffer: Buffer;
  /** UTF-8 filename, for the RFC 5987 `filename*` parameter. */
  filename: string;
  /** ASCII-only fallback for the plain `filename` parameter. */
  asciiFilename: string;
  contentHash: string;
};

/**
 * HTTP headers are latin-1, so a Hungarian filename sent as a plain
 * `filename=` parameter arrives as mojibake. Callers send this ASCII form as
 * the fallback and the UTF-8 form via `filename*` (RFC 5987).
 */
function toAsciiFilename(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip combining accents
    .replace(/[^\x20-\x7E]/g, "-")
    .replace(/-+/g, "-");
}

export class ProofOfPlayNotAvailableError extends Error {}

function pct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function hu(n: number): string {
  return n.toLocaleString("hu-HU");
}

/**
 * Builds the PDF for one campaign and one calendar month.
 *
 * Reads the persisted CampaignPlayAggregate rather than raw PlayLog, so a
 * report stays reproducible after the raw rows are purged at 60 days.
 */
export async function generateProofOfPlayReport(campaignId: string, period: string): Promise<ProofOfPlayReport> {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) throw new ProofOfPlayNotAvailableError("Érvénytelen időszak (várt formátum: ÉÉÉÉ-HH).");
  const { start: periodStart } = monthRange(Number(match[1]), Number(match[2]) - 1);

  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { client: true },
  });
  if (!campaign) throw new ProofOfPlayNotAvailableError("Nincs ilyen kampány.");

  const aggregates = await prisma.campaignPlayAggregate.findMany({
    where: { campaignId, periodStart },
    orderBy: { networkId: "asc" },
  });
  if (aggregates.length === 0) {
    throw new ProofOfPlayNotAvailableError(
      "Erre az időszakra még nincs összesített lejátszási adat. Az összesítés naponta fut.",
    );
  }

  const networks = await prisma.network.findMany({
    where: { id: { in: aggregates.map((a) => a.networkId) } },
    select: { id: true, name: true, slotCount: true, slotDurationSec: true },
  });
  const networkName = new Map(networks.map((n) => [n.id, n.name]));

  const totalPlays = aggregates.reduce((s, a) => s + a.playCount, 0);
  const totalExpected = aggregates.reduce((s, a) => s + a.expectedPlayCount, 0);
  const totalRatio = computeDeliveryRatio(totalPlays, totalExpected);

  // The hash covers the figures, not the rendered bytes: two renders of the
  // same data must agree, and a PDF embeds a creation timestamp.
  const contentHash = `sha256:${createHash("sha256")
    .update(
      JSON.stringify({
        campaignId,
        period,
        rows: aggregates.map((a) => [a.networkId, a.expectedPlayCount, a.playCount, a.playedMs, a.deviceCount]),
      }),
    )
    .digest("hex")}`;

  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Proof of play — ${campaign.title} (${period})` } });
  doc.registerFont("body", FONT_REGULAR);
  doc.registerFont("bold", FONT_BOLD);

  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));

  doc.font("bold").fontSize(18).text("Lejátszási igazolás");
  doc.font("body").fontSize(10).fillColor("#555")
    .text("Proof of play — MINTA MÉDIA KFT.")
    .moveDown(1);

  doc.fillColor("#000").fontSize(11);
  doc.font("bold").text("Kampány: ", { continued: true }).font("body").text(campaign.title);
  doc.font("bold").text("Ügyfél: ", { continued: true }).font("body").text(campaign.client.name);
  doc.font("bold").text("Időszak: ", { continued: true }).font("body").text(period);
  doc.font("bold").text("Kampány futása: ", { continued: true }).font("body")
    .text(`${formatDate(campaign.startDate)} – ${formatDate(campaign.endDate)}`);
  if (campaign.firstPublicationDate) {
    doc.font("bold").text("Első közzététel: ", { continued: true }).font("body")
      .text(formatDate(campaign.firstPublicationDate));
  }
  doc.moveDown(1);

  // ── Per-network table ────────────────────────────────────────────────
  doc.font("bold").fontSize(12).text("Hálózatonkénti teljesítés").moveDown(0.5);

  const cols = [
    { label: "Hálózat", x: 50, w: 150 },
    { label: "Képernyők", x: 200, w: 70 },
    { label: "Elvárt", x: 270, w: 80 },
    { label: "Lejátszva", x: 350, w: 80 },
    { label: "Teljesítés", x: 430, w: 75 },
  ];
  doc.fontSize(9).font("bold");
  // Capture y ONCE: each text() call advances doc.y, so re-reading it per column
  // would step every header down a line instead of forming a single row.
  const headerY = doc.y;
  for (const c of cols) doc.text(c.label, c.x, headerY, { width: c.w, lineBreak: false });
  let y = headerY + 14;
  doc.moveTo(50, y - 4).lineTo(545, y - 4).strokeColor("#ccc").stroke();

  doc.font("body");
  for (const a of aggregates) {
    const cells = [
      networkName.get(a.networkId) ?? a.networkId,
      hu(a.deviceCount),
      hu(a.expectedPlayCount),
      hu(a.playCount),
      pct(a.deliveryRatio),
    ];
    cells.forEach((value, i) => doc.text(value, cols[i].x, y, { width: cols[i].w, lineBreak: false }));
    y += 16;
  }

  doc.moveTo(50, y).lineTo(545, y).strokeColor("#ccc").stroke();
  y += 6;
  doc.font("bold");
  [["Összesen", ""], ["", ""], [hu(totalExpected), ""], [hu(totalPlays), ""], [pct(totalRatio), ""]].forEach(
    ([value], i) => doc.text(value, cols[i].x, y, { width: cols[i].w, lineBreak: false }),
  );
  y += 26;

  // ── Guarantee statement ──────────────────────────────────────────────
  doc.font("body").fontSize(10).fillColor("#000");
  const meets = totalRatio >= DELIVERY_GUARANTEE_RATIO;
  doc.fillColor(meets ? "#1a7f37" : "#b3261e").font("bold")
    .text(
      meets
        ? `A teljesítés eléri a szerződéses ${pct(DELIVERY_GUARANTEE_RATIO)} garanciát.`
        : `A teljesítés NEM éri el a szerződéses ${pct(DELIVERY_GUARANTEE_RATIO)} garanciát.`,
      50,
      y,
      { width: 495 },
    );
  doc.fillColor("#000").font("body").moveDown(1);

  // ── Methodology, so the client can check the arithmetic ──────────────
  doc.fontSize(9).fillColor("#444");
  const loopNote = networks
    .map((n) => `${n.name}: ${n.slotCount} × ${n.slotDurationSec} mp hurok`)
    .join(" · ");
  doc.text(
    "Módszertan: az elvárt lejátszásszám a hurok hosszából, a kampány adott hónapban aktív óráiból és a " +
      "hálózat aktív képernyőinek számából adódik (a képernyők a nap 24 órájában üzemelnek). " +
      `A lejátszásokat a képernyők óránként jelentik. ${loopNote}.`,
    { width: 495 },
  );
  doc.moveDown(0.5);
  doc.text(`Adat-ellenőrző összeg: ${contentHash}`, { width: 495 });
  doc.text(`Készült: ${new Date().toISOString()}`, { width: 495 });

  doc.end();
  await done;

  const filename = `lejatszasi-igazolas-${period}-${campaign.client.name.replace(/[^\p{L}\p{N}]+/gu, "-")}.pdf`;
  return {
    buffer: Buffer.concat(chunks),
    filename,
    asciiFilename: toAsciiFilename(filename),
    contentHash,
  };
}
