import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";
import { prisma } from "@/server/db/client";
import { getSetting } from "@/server/settings/service";
import { formatMoney } from "@/lib/money";
import { computePlaysPerHourPerSlot } from "@/server/signage/queries";

/**
 * Megrendelő (order form) for a campaign, ready for the client to sign —
 * the same structure as the agency order template we used to receive
 * (memo block, order lines, client's responsibility, signature), with
 * MINTA MÉDIA's letterhead and DOOH terms instead of rooftop ones (no
 * electricity/production lines; creative spec and plays per day instead).
 *
 * The signed copy comes back as an upload on the campaign (Kampányok).
 */

const FONT_DIR = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
const FONT_REGULAR = path.join(FONT_DIR, "DejaVuSans.ttf");
const FONT_BOLD = path.join(FONT_DIR, "DejaVuSans-Bold.ttf");
const LOGO = path.join(process.cwd(), "src", "server", "orders", "logo-mark.png");

/** Defaults from example.com, used until Beállítások holds them. */
const DEFAULT_EMAIL = "sales@example.com";
const DEFAULT_PHONE = "+36 70 600 5009";
/** Payment term on our invoices (see attemptIssueInvoice). */
const PAYMENT_TERM_DAYS = 15;
/** Creative hand-over deadline before the campaign starts. */
const CREATIVE_DEADLINE_WORKDAYS = 3;

const INK = "#0B0C14";
const MUTED = "#5b5f6e";
const BRAND = ["#6D3CE1", "#3E6FF0", "#1EC8D8", "#E23E9C", "#FF8A3D"];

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
const huDate = (d: Date) => `${d.getUTCFullYear()}. ${MONTHS_HU[d.getUTCMonth()]} ${d.getUTCDate()}.`;

export class OrderNotAvailableError extends Error {}

export async function generateOrderPdf(
  campaignId: string,
): Promise<{ buffer: Buffer; filename: string; asciiFilename: string }> {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: {
      client: true,
      network: true,
      screens: {
        include: {
          location: { include: { devices: { select: { assetId: true }, orderBy: { assetId: "asc" }, take: 1 } } },
        },
      },
    },
  });
  if (!campaign) throw new OrderNotAvailableError("Nincs ilyen kampány.");

  const [companyName, taxId, address, email, phone] = await Promise.all([
    getSetting("company.name"),
    getSetting("company.taxId"),
    getSetting("company.address"),
    getSetting("company.email"),
    getSetting("company.phone"),
  ]);
  const legalName = companyName || "Minta Média Kft.";
  const company = {
    name: legalName,
    /** For the salutation and the recipient line: "Kft." rather than the full legal form. */
    shortName: legalName.replace(/korlátolt felelősségű társaság/i, "Kft.").trim(),
    taxId: taxId || "",
    address: address || "",
    email: email || DEFAULT_EMAIL,
    phone: phone || DEFAULT_PHONE,
  };

  const today = new Date();
  const endInclusive = new Date(campaign.endDate.getTime() - 24 * 60 * 60 * 1000);
  const loopSec = campaign.network.slotCount * campaign.network.slotDurationSec;
  const playsPerDay = computePlaysPerHourPerSlot(campaign.network.slotCount, campaign.network.slotDurationSec) * 24;
  const screens = campaign.screens
    .map((s) => ({
      code: s.location.devices[0]?.assetId ?? "—",
      address: s.location.address ?? s.location.name,
    }))
    .sort((a, b) => a.code.localeCompare(b.code, "hu"));
  const clientLabel = campaign.client.billingName || campaign.client.name;

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 50, bottom: 50, left: 56, right: 56 },
    bufferPages: true,
    info: { Title: `Megrendelő — ${campaign.title}`, Author: company.name },
  });
  doc.registerFont("body", FONT_REGULAR);
  doc.registerFont("bold", FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  // ── Letterhead ────────────────────────────────────────────────────────
  doc.image(LOGO, left, 48, { width: 26, height: 26 });
  doc.font("bold").fontSize(15).fillColor(INK).text("DOOH", left + 34, 52, { continued: true, lineBreak: false });
  const grad = doc.linearGradient(left + 80, 0, left + 140, 0);
  BRAND.forEach((c, i) => grad.stop(i / (BRAND.length - 1), c));
  doc.fillColor(grad).text("PAMIN", { lineBreak: false });
  doc.font("body").fontSize(8).fillColor(MUTED);
  const companyLines = [
    company.name,
    company.address,
    company.taxId ? `Adószám: ${company.taxId}` : "",
    `${company.email} · ${company.phone}`,
  ].filter(Boolean);
  doc.text(companyLines.join("\n"), left, 48, { width, align: "right", lineGap: 1 });

  const ruleY = 98;
  const rule = doc.linearGradient(left, 0, left + width, 0);
  BRAND.forEach((c, i) => rule.stop(i / (BRAND.length - 1), c));
  doc.rect(left, ruleY, width, 1.5).fill(rule);

  // ── Title + memo block ───────────────────────────────────────────────
  doc.fillColor(INK).font("bold").fontSize(18).text("MEGRENDELŐ", left, ruleY + 22);
  doc.font("body").fontSize(10).fillColor(MUTED).text("Digitális kültéri (DOOH) hirdetési felület").moveDown(1.2);

  const labelW = 95;
  const row = (label: string, value: string, opts: { gap?: number } = {}) => {
    const y = doc.y;
    doc.font("bold").fontSize(10).fillColor(INK).text(label, left, y, { width: labelW });
    doc.font("body").text(value, left + labelW, y, { width: width - labelW });
    doc.moveDown(opts.gap ?? 0.35);
  };

  row("Címzett:", `${company.shortName} — értékesítés (${company.email})`);
  row(
    "Feladó:",
    [clientLabel, campaign.client.contactName].filter(Boolean).join(", ") +
      (campaign.client.billingAddress || campaign.client.address
        ? `\n${campaign.client.billingAddress || campaign.client.address}`
        : "") +
      (campaign.client.taxId ? `\nAdószám: ${campaign.client.taxId}` : ""),
  );
  row("Dátum:", huDate(today));
  row("Tárgy:", `Megrendelés — ${campaign.title}`, { gap: 1.2 });

  // ── Body ─────────────────────────────────────────────────────────────
  doc.font("body").fontSize(10.5).fillColor(INK);
  doc.text(`Tisztelt ${company.shortName}!`, left).moveDown(0.6);
  doc.text(
    "Ezúton megrendeljük az alábbi digitális kültéri (DOOH) reklámfelületeket az alábbiaknak megfelelően:",
    left,
    doc.y,
    { width },
  );
  doc.moveDown(0.9);

  row("Kampány:", campaign.title);
  row(
    "Hálózat:",
    `${campaign.network.name}, ${screens.length} képernyő${screens.length > 0 ? " (felsorolva a mellékletben)" : ""}`,
  );
  row("Időszak:", `${huDate(campaign.startDate)} – ${huDate(endInclusive)}`);
  row(
    "Megjelenés:",
    `1 × ${campaign.network.slotDurationSec} mp spot hurkonként (hurok: ${campaign.network.slotCount} × ${campaign.network.slotDurationSec} mp = ${loopSec} mp), ` +
      `kb. ${playsPerDay.toLocaleString("hu-HU")} megjelenés / képernyő / nap.`,
  );
  row(
    "Kreatív:",
    `MP4 videó vagy PNG/JPEG kép, álló 2160 × 3840 (9:16), ${campaign.network.slotDurationSec} mp. Több kreatív esetén körbeforgásban.`,
  );
  row(
    "Média díj:",
    `${formatMoney(campaign.priceMinor)} + Áfa / hó, az összes felsorolt képernyőre együtt. ` +
      "A kezdő, záró vagy lemondási hónapban a díj a futó napokkal arányos.",
  );
  row(
    "Fizetés:",
    `Forintban, átutalással, havonta előre: a számlát minden hónap elején állítjuk ki a tárgyhónapra, ${PAYMENT_TERM_DAYS} napos fizetési határidővel. ` +
      "Lemondás esetén csak a lemondás napjáig lefutott napok kerülnek kiszámlázásra.",
    { gap: 1 },
  );

  doc.font("body").fontSize(10.5).text(
    `A(z) ${clientLabel}, mint Megrendelő felelősséget vállal a kreatív anyag időben történő leadásáért. ` +
      `A leadás határideje: ${CREATIVE_DEADLINE_WORKDAYS} munkanappal a kampánykezdés előtt. ` +
      "A késedelmes leadás nem befolyásolja a kampány időszakát és a havi díjat.",
    left,
    doc.y,
    { width, align: "justify" },
  );

  // ── Signature ────────────────────────────────────────────────────────
  doc.moveDown(2);
  doc.text(`Budapest, ${huDate(today)}`, left);
  doc.moveDown(3.2);
  const sigX = left + width - 220;
  const sigY = doc.y;
  doc.moveTo(sigX, sigY).lineTo(sigX + 220, sigY).lineWidth(0.7).strokeColor(INK).stroke();
  doc.font("bold").fontSize(10).text(clientLabel, sigX, sigY + 5, { width: 220, align: "center" });
  doc.font("body").fontSize(9).fillColor(MUTED).text("Megrendelő — cégszerű aláírás, P.H.", sigX, doc.y, {
    width: 220,
    align: "center",
  });

  // ── Annex: screens ───────────────────────────────────────────────────
  if (screens.length > 0) {
    doc.addPage();
    doc.fillColor(INK).font("bold").fontSize(13).text("Melléklet — képernyők", left, 50);
    doc.font("body").fontSize(9.5).fillColor(MUTED).text(`${campaign.title} · ${campaign.network.name}`).moveDown(0.8);
    doc.fillColor(INK);
    const codeW = 90;
    doc.font("bold").fontSize(9.5).text("Kód", left, doc.y, { width: codeW, continued: false });
    doc.moveUp().text("Cím", left + codeW, doc.y, { width: width - codeW });
    doc.moveDown(0.3);
    doc.font("body");
    for (const s of screens) {
      if (doc.y > doc.page.height - 70) doc.addPage();
      const y = doc.y;
      doc.text(s.code, left, y, { width: codeW });
      doc.text(s.address, left + codeW, y, { width: width - codeW });
      doc.moveDown(0.15);
    }
  }

  // Footer on every page: order reference, so a signed scan maps back to the campaign.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font("body").fontSize(7.5).fillColor(MUTED).text(
      `Megrendelő azonosító: ${campaign.id} · ${i - range.start + 1}/${range.count}`,
      left,
      doc.page.height - 38,
      { width, align: "center", lineBreak: false },
    );
  }

  doc.end();
  await done;

  const safe = campaign.title.replace(/[\\/:*?"<>|]/g, "-");
  const filename = `Megrendelő — ${safe}.pdf`;
  const asciiFilename = `megrendelo-${campaign.id}.pdf`;
  return { buffer: Buffer.concat(chunks), filename, asciiFilename };
}
