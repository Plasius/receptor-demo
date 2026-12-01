import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { ProofReportData } from "@/server/signage/proof-report-data";
import { kpiCards, percent, periodText, progressFacts, thousands } from "@/server/signage/proof-report-docx";

/**
 * The client proof of play as PDF — the same report as the Word download (user, 2026-11-17:
 * „the pdf button should download the same report's pdf version”). Same figures, same look:
 * navy header with the official logo, the brand accents, KPI cards, one row per site; no
 * notes and no footer. Long site lists continue on further pages with the table header repeated.
 */

const FONT_DIR = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
const LOGO = path.join(process.cwd(), "public", "brand", "logo-on-dark.png");
const NAVY = "#1B1C3A";
const INK = "#1C1E3B";
const GREY = "#6B6E84";
const FAINT = "#8E90AE";
const CARD = "#F3F3F7";
const ACCENTS = ["#7B3FE4", "#E23C8C", "#F39A2B", "#1FB5A5"];
const GREEN = "#1A7F37";
const AMBER = "#B7791F";

const W = 595.28;
const H = 841.89;
const M = 40;
const ROW_H = 15.4;

export async function buildProofPdf(d: ProofReportData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Lejátszási igazolás — ${d.title}`, Author: "Minta Média Kft." } });
  doc.registerFont("r", path.join(FONT_DIR, "DejaVuSans.ttf"));
  doc.registerFont("b", path.join(FONT_DIR, "DejaVuSans-Bold.ttf"));
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));

  const ratio = d.expected > 0 ? d.delivered / d.expected : 0;
  const spot = `1 spot (${d.slotDurationSec} mp) a ${d.slotCount} × ${d.slotDurationSec} mp-es loopban`;

  // ── Header ──────────────────────────────────────────────────────────────
  doc.rect(0, 0, W, 212).fill(NAVY);
  ACCENTS.forEach((c, i) => doc.rect((i * W) / 4, 212, W / 4, 4).fill(c));
  doc.image(LOGO, M, 24, { height: 58 });
  doc.fillColor("#B9BBD6").font("r").fontSize(9).text("LEJÁTSZÁSI IGAZOLÁS  ·  PROOF OF PLAY", M, 98, { characterSpacing: 0.6 });
  doc.fillColor("#FFFFFF").font("b").fontSize(26).text(d.title, M, 113, { width: W - 2 * M, height: 36, ellipsis: true });
  doc.fillColor("#DADCEB").font("r").fontSize(10.5)
    .text(`${d.clientIsAgency ? "Megrendelő (ügynökség)" : "Megrendelő"}: ${d.clientName}`, M, 160, { width: W - 2 * M, lineBreak: false, ellipsis: true })
    .text(`Időszak: ${periodText(d.firstDay, d.lastDay)}${d.running ? " (folyamatban)" : ""}  ·  Hálózat: ${d.networkName}`, M, 175, { width: W - 2 * M, lineBreak: false, ellipsis: true })
    .text(`Megjelenés: ${spot}`, M, 190, { width: W - 2 * M, lineBreak: false });

  // ── KPI cards ───────────────────────────────────────────────────────────
  const kpis = kpiCards(d);
  const cardW = (W - 2 * M - 30) / 4;
  kpis.forEach(([label, value], i) => {
    const x = M + i * (cardW + 10);
    doc.roundedRect(x, 230, cardW, 58, 6).fill(CARD);
    doc.rect(x, 240, 3, 38).fill(ACCENTS[i]);
    doc.fillColor(INK).font("b").fontSize(17).text(value, x + 12, 242, { width: cardW - 16, lineBreak: false });
    doc.fillColor(GREY).font("r").fontSize(8.5).text(label, x + 12, 267, { width: cardW - 16, lineBreak: false });
  });

  // ── Per-site table ──────────────────────────────────────────────────────
  const cols = [
    { k: "#", x: M, w: 22, a: "left" as const },
    { k: "Helyszín", x: M + 24, w: 204, a: "left" as const },
    { k: "Képernyő", x: M + 230, w: 70, a: "left" as const },
    { k: d.running ? "Eddig vállalt" : "Vállalt", x: M + 300, w: 78, a: "right" as const },
    { k: "Lejátszva", x: M + 380, w: 66, a: "right" as const },
    { k: "Teljesítés", x: M + 448, w: 66, a: "right" as const },
  ];
  const tableHead = (top: number) => {
    doc.rect(M, top - 4, W - 2 * M, 18).fill(NAVY);
    doc.fillColor("#FFFFFF").font("b").fontSize(8);
    cols.forEach((c) => doc.text(c.k, c.x + 4, top + 1, { width: c.w - 4, align: c.a, lineBreak: false }));
    return top + 16;
  };

  let y = 302;

  // ── Progress while running ──────────────────────────────────────────────
  const progress = progressFacts(d);
  if (progress) {
    const barW = W - 2 * M;
    const bar = (top: number, share: number, color: string) => {
      doc.roundedRect(M, top, barW, 7, 3.5).fill(CARD);
      if (share > 0) doc.roundedRect(M, top, Math.max(7, barW * share), 7, 3.5).fill(color);
    };
    doc.fillColor(INK).font("b").fontSize(11).text("A kampány állása", M, y);
    doc.fillColor(GREY).font("r").fontSize(8.5).text(progress.asOf, M + 130, y + 2.5, { width: barW - 130, align: "right" });
    doc.fillColor(INK).font("r").fontSize(8.6).text(progress.elapsedText, M, y + 20);
    bar(y + 32, progress.elapsedShare, FAINT);
    doc.fillColor(INK).font("r").fontSize(8.6).text(progress.deliveredText, M, y + 46);
    bar(y + 58, progress.deliveredShare, ACCENTS[3]);
    doc.fillColor(progress.verdictOk ? GREEN : AMBER).font("b").fontSize(9).text(progress.verdict, M, y + 74, { width: barW });
    doc.fillColor(INK).font("r").fontSize(8.6).text(progress.projection, M, y + 88, { width: barW });
    y += 114;
  }
  doc.fillColor(INK).font("b").fontSize(11).text("Helyszínenkénti lejátszások", M, y);
  y = tableHead(y + 20);
  d.sites.forEach((s, i) => {
    if (y + ROW_H > H - M - 24) {
      doc.addPage({ size: "A4", margin: 0 });
      y = tableHead(M + 4);
    }
    if (i % 2 === 0) doc.rect(M, y - 3, W - 2 * M, ROW_H).fill(CARD);
    const r = s.expected > 0 ? s.delivered / s.expected : 0;
    const cells = [
      s.noMinimum ? "" : String(i + 1).padStart(2, "0"),
      s.address,
      s.assetId,
      s.noMinimum ? "–" : thousands(s.expected),
      thousands(s.delivered),
      s.noMinimum ? "–" : percent(r),
    ];
    cells.forEach((v, j) => {
      const c = cols[j];
      doc.fillColor(j === 5 ? (s.noMinimum ? INK : r >= 0.97 ? GREEN : AMBER) : j === 0 ? FAINT : INK)
        .font(j >= 4 ? "b" : "r").fontSize(8.3)
        .text(v, c.x + 4, y + 1.5, { width: c.w - 4, align: c.a, lineBreak: false, ellipsis: true });
    });
    y += ROW_H;
  });
  doc.moveTo(M, y + 1).lineTo(W - M, y + 1).lineWidth(0.8).strokeColor(NAVY).stroke();
  y += 6;
  doc.fillColor(INK).font("b").fontSize(8.6);
  ([["Összesen", 1], [thousands(d.expected), 3], [thousands(d.delivered), 4], [percent(ratio), 5]] as [string, number][]).forEach(([v, j]) => {
    const c = cols[j];
    doc.text(v, c.x + 4, y, { width: c.w - 4, align: c.a, lineBreak: false });
  });

  doc.end();
  await done;
  return Buffer.concat(chunks);
}
