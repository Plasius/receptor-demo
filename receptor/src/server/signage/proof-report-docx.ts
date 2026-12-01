import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import type { ProofReportData } from "@/server/signage/proof-report-data";

/**
 * The client proof-of-play document as Word (user, 2026-11-17: „downloadable for every
 * campaign, but as docx” — editable before it goes out). Same look as the „Igazoló PPT”
 * and the first Novastream PDF: navy header with the official logo, the four brand
 * accents, KPI cards, then one row per site. No notes and no footer (user, 2026-11-17).
 */

const NAVY = "1B1C3A";
const INK = "1C1E3B";
const GREY = "6B6E84";
const FAINT = "8E90AE";
const CARD = "F3F3F7";
const ACCENTS = ["7B3FE4", "E23C8C", "F39A2B", "1FB5A5"];
const GREEN = "1A7F37";
const AMBER = "B7791F";
const FONT = "Arial";
const MONTHS = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];

/** Content width of A4 with 1.5 cm margins, in twentieths of a point. */
const PAGE_W = 11906;
const MARGIN = 850;
const CONTENT_W = PAGE_W - 2 * MARGIN;

const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };

export const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
export const percent = (r: number) => `${(r * 100).toFixed(1).replace(".", ",")}%`;

/** "2026. november 1. – november 15." */
export function periodText(first: Date, last: Date): string {
  const a = `${first.getUTCFullYear()}. ${MONTHS[first.getUTCMonth()]} ${first.getUTCDate()}.`;
  const b = `${last.getUTCFullYear() !== first.getUTCFullYear() ? `${last.getUTCFullYear()}. ` : ""}${MONTHS[last.getUTCMonth()]} ${last.getUTCDate()}.`;
  return `${a} – ${b}`;
}

const decimal1 = (n: number) => n.toFixed(1).replace(".", ",").replace(/,0$/, "");

/**
 * While a campaign runs (user, 2026-11-23): the whole commitment next to what was due so far,
 * the time gone against the share of the whole commitment already played, and whether the pace
 * holds. Null once the campaign is over.
 */
export function progressFacts(d: ProofReportData) {
  if (!d.running) return null;
  const ratio = d.expected > 0 ? d.delivered / d.expected : 0;
  const elapsedDays = d.elapsedShare * d.campaignDays;
  const deliveredShare = d.totalExpected > 0 ? d.delivered / d.totalExpected : 0;
  const projected = d.elapsedShare > 0 ? Math.round(d.delivered / d.elapsedShare) : 0;
  const asOf = new Intl.DateTimeFormat("hu-HU", {
    timeZone: "Europe/Budapest", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(d.windowEnd);
  const verdictOk = ratio >= 1;
  const verdict = verdictOk
    ? `Ütemben: az eddigi lejátszások az időarányos vállalás ${percent(ratio)}-át teljesítik.`
    : `Elmaradás: az eddigi lejátszások az időarányos vállalás ${percent(ratio)}-át teljesítik.`;
  return {
    asOf: `Állapot: ${asOf}`,
    elapsedShare: Math.min(1, d.elapsedShare),
    elapsedText: `Eltelt idő: ${decimal1(elapsedDays)} / ${d.campaignDays} nap (${percent(d.elapsedShare)})`,
    deliveredShare: Math.min(1, deliveredShare),
    deliveredText: `Teljes vállalásból lejátszva: ${thousands(d.delivered)} / ${thousands(d.totalExpected)} (${percent(deliveredShare)})`,
    verdict,
    verdictOk,
    projection: `Ezzel az ütemmel a kampány végére várhatóan ${thousands(projected)} lejátszás (a teljes vállalás ${percent(d.totalExpected > 0 ? projected / d.totalExpected : 0)}-a).`,
  };
}

/** KPI cards: a finished campaign shows sites and totals; a running one the whole and the to-date figures. */
export function kpiCards(d: ProofReportData): [string, string][] {
  const ratio = d.expected > 0 ? d.delivered / d.expected : 0;
  if (d.running) {
    return [
      ["Teljes vállalt minimum", thousands(d.totalExpected)],
      ["Eddig vállalt (időarányos)", thousands(d.expected)],
      ["Eddig lejátszva", thousands(d.delivered)],
      ["Időarányos teljesítés", percent(ratio)],
    ];
  }
  return [
    ["Helyszín", String(d.sites.filter((s) => !s.noMinimum).length)],
    ["Vállalt minimum", thousands(d.expected)],
    ["Lejátszva", thousands(d.delivered)],
    ["Teljesítés", percent(ratio)],
  ];
}

function run(text: string, o: { size?: number; bold?: boolean; color?: string; allCaps?: boolean } = {}) {
  return new TextRun({ text, font: FONT, size: (o.size ?? 9) * 2, bold: o.bold, color: o.color ?? INK, allCaps: o.allCaps });
}

function para(children: TextRun[] | TextRun, o: { align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number; before?: number } = {}) {
  return new Paragraph({
    children: Array.isArray(children) ? children : [children],
    alignment: o.align,
    spacing: { after: o.after ?? 0, before: o.before ?? 0 },
  });
}

function cell(children: Paragraph[], o: { width: number; fill?: string; left?: string; margins?: number; vAlign?: "top" | "center" | "bottom" }) {
  const m = o.margins ?? 80;
  return new TableCell({
    children,
    width: { size: o.width, type: WidthType.DXA },
    shading: o.fill ? { type: ShadingType.CLEAR, color: "auto", fill: o.fill } : undefined,
    verticalAlign: o.vAlign ?? VerticalAlign.CENTER,
    margins: { top: m, bottom: m, left: m + 40, right: m + 40 },
    borders: {
      top: NONE,
      bottom: NONE,
      right: NONE,
      left: o.left ? { style: BorderStyle.SINGLE, size: 24, color: o.left } : NONE,
    },
  });
}

export async function buildProofDocx(d: ProofReportData): Promise<Buffer> {
  const logo = await readFile(path.join(process.cwd(), "public", "brand", "logo-on-dark.png"));
  const period = periodText(d.firstDay, d.lastDay);
  const ratio = d.expected > 0 ? d.delivered / d.expected : 0;
  const spot = `1 spot (${d.slotDurationSec} mp) a ${d.slotCount} × ${d.slotDurationSec} mp-es loopban`;

  // ── Header: navy block with logo and campaign facts ────────────────────
  const header = new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: [CONTENT_W],
    layout: TableLayoutType.FIXED,
    borders: NO_BORDERS,
    rows: [
      new TableRow({
        children: [
          cell(
            [
              new Paragraph({
                children: [new ImageRun({ type: "png", data: logo, transformation: { width: 110, height: 80 } })],
                spacing: { after: 160 },
              }),
              para(run("Lejátszási igazolás  ·  Proof of play", { size: 8.5, color: "B9BBD6", allCaps: true }), { after: 40 }),
              para(run(d.title, { size: 24, bold: true, color: "FFFFFF" }), { after: 120 }),
              para(run(`${d.clientIsAgency ? "Megrendelő (ügynökség)" : "Megrendelő"}: ${d.clientName}`, { size: 10, color: "DADCEB" }), { after: 20 }),
              para(run(`Időszak: ${period}${d.running ? " (folyamatban)" : ""}  ·  Hálózat: ${d.networkName}`, { size: 10, color: "DADCEB" }), { after: 20 }),
              para(run(`Megjelenés: ${spot}`, { size: 10, color: "DADCEB" })),
            ],
            { width: CONTENT_W, fill: NAVY, margins: 260 },
          ),
        ],
      }),
      new TableRow({
        height: { value: 70, rule: "exact" },
        children: [cell([para(run(""))], { width: CONTENT_W, fill: NAVY, margins: 0 })],
      }),
    ],
  });
  const accentBar = new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: ACCENTS.map(() => CONTENT_W / 4),
    layout: TableLayoutType.FIXED,
    borders: NO_BORDERS,
    rows: [
      new TableRow({
        height: { value: 80, rule: "exact" },
        children: ACCENTS.map((c) => cell([para(run("", { size: 1 }))], { width: CONTENT_W / 4, fill: c, margins: 0 })),
      }),
    ],
  });

  // ── KPI cards ───────────────────────────────────────────────────────────
  const kpis = kpiCards(d);
  const gap = 160;
  const kpiW = (CONTENT_W - 3 * gap) / 4;
  const kpiCells: TableCell[] = [];
  kpis.forEach(([label, value], i) => {
    kpiCells.push(
      cell(
        [para(run(value, { size: 16, bold: true }), { after: 20 }), para(run(label, { size: 8.5, color: GREY }))],
        { width: kpiW, fill: CARD, left: ACCENTS[i], margins: 120 },
      ),
    );
    if (i < 3) kpiCells.push(cell([para(run(""))], { width: gap, margins: 0 }));
  });
  const kpiTable = new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: kpis.flatMap((_, i) => (i < 3 ? [kpiW, gap] : [kpiW])),
    layout: TableLayoutType.FIXED,
    borders: NO_BORDERS,
    rows: [new TableRow({ children: kpiCells })],
  });

  // ── Per-site table ──────────────────────────────────────────────────────
  const colW = [520, 4126, 1500, 1200, 1300, 1560];
  const heads = ["#", "Helyszín", "Képernyő", d.running ? "Eddig vállalt" : "Vállalt", "Lejátszva", "Teljesítés"];
  const right = (i: number) => (i >= 3 ? AlignmentType.RIGHT : AlignmentType.LEFT);
  const headRow = new TableRow({
    tableHeader: true,
    children: heads.map((h, i) =>
      cell([para(run(h, { size: 8, bold: true, color: "FFFFFF" }), { align: right(i) })], { width: colW[i], fill: NAVY, margins: 60 }),
    ),
  });
  const siteRows = d.sites.map((s, idx) => {
    const r = s.expected > 0 ? s.delivered / s.expected : 0;
    const values = [
      s.noMinimum ? "" : String(idx + 1).padStart(2, "0"),
      s.address,
      s.assetId,
      s.noMinimum ? "–" : thousands(s.expected),
      thousands(s.delivered),
      s.noMinimum ? "–" : percent(r),
    ];
    return new TableRow({
      cantSplit: true,
      children: values.map((v, i) =>
        cell(
          [
            para(
              run(v, {
                size: 8.5,
                bold: i >= 4,
                color: i === 5 ? (s.noMinimum ? INK : r >= 0.97 ? GREEN : AMBER) : i === 0 ? FAINT : INK,
              }),
              { align: right(i) },
            ),
          ],
          { width: colW[i], fill: idx % 2 === 0 ? CARD : undefined, margins: 50 },
        ),
      ),
    });
  });
  const totalRow = new TableRow({
    children: ["", "Összesen", "", thousands(d.expected), thousands(d.delivered), percent(ratio)].map((v, i) =>
      new TableCell({
        children: [para(run(v, { size: 9, bold: true }), { align: right(i) })],
        width: { size: colW[i], type: WidthType.DXA },
        margins: { top: 80, bottom: 80, left: 90, right: 90 },
        borders: { top: { style: BorderStyle.SINGLE, size: 12, color: NAVY }, bottom: NONE, left: NONE, right: NONE },
      }),
    ),
  });
  const siteTable = new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: colW,
    layout: TableLayoutType.FIXED,
    borders: NO_BORDERS,
    rows: [headRow, ...siteRows, totalRow],
  });

  // ── Progress while running ──────────────────────────────────────────────
  const progress = progressFacts(d);
  const bar = (share: number, color: string) => {
    const filled = Math.max(1, Math.round(CONTENT_W * share));
    const rest = CONTENT_W - filled;
    return new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: rest > 0 ? [filled, rest] : [CONTENT_W],
      layout: TableLayoutType.FIXED,
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          height: { value: 160, rule: "exact" },
          children: [
            cell([para(run("", { size: 1 }))], { width: filled, fill: color, margins: 0 }),
            ...(rest > 0 ? [cell([para(run("", { size: 1 }))], { width: rest, fill: CARD, margins: 0 })] : []),
          ],
        }),
      ],
    });
  };
  const progressBlock = progress
    ? [
        para(run("A kampány állása", { size: 11, bold: true }), { before: 280, after: 40 }),
        para(run(progress.asOf, { size: 8.5, color: GREY }), { after: 120 }),
        para(run(progress.elapsedText, { size: 9 }), { after: 40 }),
        bar(progress.elapsedShare, FAINT),
        para(run(progress.deliveredText, { size: 9 }), { before: 120, after: 40 }),
        bar(progress.deliveredShare, ACCENTS[3]),
        para(run(progress.verdict, { size: 9.5, bold: true, color: progress.verdictOk ? GREEN : AMBER }), { before: 160, after: 20 }),
        para(run(progress.projection, { size: 9 })),
      ]
    : [];

  const doc = new Document({
    creator: "Minta Média Kft.",
    title: `Lejátszási igazolás — ${d.title}`,
    styles: { default: { document: { run: { font: FONT, size: 18, color: INK } } } },
    sections: [
      {
        properties: {
          page: { size: { width: PAGE_W, height: 16838 }, margin: { top: 700, bottom: 700, left: MARGIN, right: MARGIN } },
        },
        children: [
          header,
          accentBar,
          para(run(""), { after: 200 }),
          kpiTable,
          ...progressBlock,
          para(run("Helyszínenkénti lejátszások", { size: 11, bold: true }), { before: 280, after: 120 }),
          siteTable,
        ],
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}
