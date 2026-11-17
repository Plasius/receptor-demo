import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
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
 * accents, KPI cards, then one row per site.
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

const budapestDate = (d: Date) =>
  new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "long", day: "numeric" }).format(d);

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

export async function buildProofDocx(d: ProofReportData, now: Date = new Date()): Promise<Buffer> {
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
  const kpis: [string, string][] = [
    ["Helyszín", String(d.sites.length)],
    ["Vállalt minimum", thousands(d.expected)],
    ["Lejátszva", thousands(d.delivered)],
    ["Teljesítés", percent(ratio)],
  ];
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
  const heads = ["#", "Helyszín", "Képernyő", "Vállalt", "Lejátszva", "Teljesítés"];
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
      String(idx + 1).padStart(2, "0"),
      s.district ? `${s.address} (${s.district})` : s.address,
      s.assetId,
      thousands(s.expected),
      thousands(s.delivered),
      percent(r),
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
                color: i === 5 ? (r >= 0.97 ? GREEN : AMBER) : i === 0 ? FAINT : INK,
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

  // ── Notes ───────────────────────────────────────────────────────────────
  const notes = [
    `Vállalt minimum: napi ${thousands(d.minPerDay)} lejátszás képernyőnként (${spot}), a kampány ${d.days} napjára ${thousands(d.sites[0]?.expected ?? 0)} helyszínenként. Ha a loopban kevesebb hirdetés fut, a loop rövidebb, és a spot ennél gyakrabban jelenik meg — ezért lehet a teljesítés 100% felett.`,
    "Lejátszva: a képernyők által óránként jelentett, sikeres lejátszások száma; a hibásan lejátszottak nincsenek benne. A kijelzők a nap 24 órájában működnek, budapesti idő szerint.",
    ...d.sites
      .filter((s) => s.startedLate)
      .map((s) => `A ${s.address} helyszín ${budapestDate(s.startedLate!)} kezdte meg a működést, ezért ott kevesebb idő jutott a kampányra.`),
    ...(d.running ? [`A kampány még tart: a számok ${budapestDate(d.windowEnd)} állapotot mutatják.`] : []),
  ];

  const doc = new Document({
    creator: "Minta Média Kft.",
    title: `Lejátszási igazolás — ${d.title}`,
    styles: { default: { document: { run: { font: FONT, size: 18, color: INK } } } },
    sections: [
      {
        properties: {
          page: { size: { width: PAGE_W, height: 16838 }, margin: { top: 700, bottom: 700, left: MARGIN, right: MARGIN, footer: 350 } },
        },
        footers: {
          default: new Footer({
            children: [
              para([
                run("Minta Média Kft. · Digitális kültéri reklám · sales@example.com", { size: 7.5, color: FAINT }),
                run(`      Készült: ${budapestDate(now)}`, { size: 7.5, color: FAINT }),
              ]),
            ],
          }),
        },
        children: [
          header,
          accentBar,
          para(run(""), { after: 200 }),
          kpiTable,
          para(run("Helyszínenkénti lejátszások", { size: 11, bold: true }), { before: 280, after: 120 }),
          siteTable,
          ...notes.map((n) => para(run(n, { size: 7.5, color: GREY }), { before: 80 })),
        ],
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}
