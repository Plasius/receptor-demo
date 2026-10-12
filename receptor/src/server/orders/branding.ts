import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";
import { getSetting } from "@/server/settings/service";

/**
 * MINTA MÉDIA letterhead for client-facing PDFs (megrendelő, anyagleadási
 * specifikáció): logo, gradient wordmark, company block from Beállítások.
 */

const FONT_DIR = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
const FONT_REGULAR = path.join(FONT_DIR, "DejaVuSans.ttf");
const FONT_BOLD = path.join(FONT_DIR, "DejaVuSans-Bold.ttf");
const LOGO = path.join(process.cwd(), "src", "server", "orders", "logo-mark.png");

/** Defaults from example.com, used until Beállítások holds them. */
const DEFAULT_EMAIL = "sales@example.com";
const DEFAULT_PHONE = "+36 70 600 5009";

export const INK = "#0B0C14";
export const MUTED = "#5b5f6e";
export const BRAND = ["#6D3CE1", "#3E6FF0", "#1EC8D8", "#E23E9C", "#FF8A3D"];

/** Creative hand-over deadline before a campaign starts (megrendelő + specifikáció). */
export const CREATIVE_DEADLINE_WORKDAYS = 3;

const MONTHS_HU = [
  "január",
  "február",
  "március",
  "április",
  "május",
  "június",
  "július",
  "augusztus",
  "szeptember",
  "október",
  "november",
  "december",
];
export const huDate = (d: Date) => `${d.getUTCFullYear()}. ${MONTHS_HU[d.getUTCMonth()]} ${d.getUTCDate()}.`;

export type Company = {
  name: string;
  /** "Kft." rather than the full legal form — for salutations and short lines. */
  shortName: string;
  taxId: string;
  address: string;
  email: string;
  phone: string;
};

export async function loadCompany(): Promise<Company> {
  const [name, taxId, address, email, phone] = await Promise.all([
    getSetting("company.name"),
    getSetting("company.taxId"),
    getSetting("company.address"),
    getSetting("company.email"),
    getSetting("company.phone"),
  ]);
  const legalName = name || "Minta Média Kft.";
  return {
    name: legalName,
    shortName: legalName.replace(/korlátolt felelősségű társaság/i, "Kft.").trim(),
    taxId: taxId || "",
    address: address || "",
    email: email || DEFAULT_EMAIL,
    phone: phone || DEFAULT_PHONE,
  };
}

export function gradient(doc: PDFKit.PDFDocument, x1: number, x2: number) {
  const g = doc.linearGradient(x1, 0, x2, 0);
  BRAND.forEach((c, i) => g.stop(i / (BRAND.length - 1), c));
  return g;
}

/** An A4 document with our fonts registered, collecting its bytes. */
export function newBrandedPdf(title: string, author: string) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 50, bottom: 50, left: 56, right: 56 },
    bufferPages: true,
    info: { Title: title, Author: author },
  });
  doc.registerFont("body", FONT_REGULAR);
  doc.registerFont("bold", FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const finished = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
  return {
    doc,
    left: doc.page.margins.left,
    width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
    /** Ends the document and resolves with its bytes. */
    finish: () => {
      doc.end();
      return finished;
    },
  };
}

/** Logo + wordmark left, company block right, gradient rule. Returns the y below the rule. */
export function drawLetterhead(doc: PDFKit.PDFDocument, company: Company, left: number, width: number): number {
  doc.image(LOGO, left, 48, { width: 26, height: 26 });
  doc.font("bold").fontSize(15).fillColor(INK).text("DOOH", left + 34, 52, { continued: true, lineBreak: false });
  doc.fillColor(gradient(doc, left + 80, left + 140)).text("PAMIN", { lineBreak: false });
  doc.font("body").fontSize(8).fillColor(MUTED);
  const lines = [
    company.name,
    company.address,
    company.taxId ? `Adószám: ${company.taxId}` : "",
    `${company.email} · ${company.phone}`,
  ].filter(Boolean);
  doc.text(lines.join("\n"), left, 48, { width, align: "right", lineGap: 1 });

  const ruleY = 98;
  doc.rect(left, ruleY, width, 1.5).fill(gradient(doc, left, left + width));
  return ruleY;
}

/** Small grey centred footer on every page. */
export function drawFooters(doc: PDFKit.PDFDocument, left: number, width: number, text: (page: number, pages: number) => string) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // The footer sits inside the bottom margin; without lifting it pdfkit
    // would treat the text as overflow and append a blank page.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("body").fontSize(7.5).fillColor(MUTED).text(text(i - range.start + 1, range.count), left, doc.page.height - 38, {
      width,
      align: "center",
      lineBreak: false,
    });
    doc.page.margins.bottom = bottom;
  }
}
