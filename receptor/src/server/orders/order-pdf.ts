import "server-only";
import { prisma } from "@/server/db/client";
import { formatMoney } from "@/lib/money";
import { computePlaysPerHourPerSlot } from "@/server/signage/queries";
import { isPeriodFee } from "@/server/invoicing/proration";
import {
  CREATIVE_DEADLINE_WORKDAYS,
  INK,
  MUTED,
  drawFooters,
  drawLetterhead,
  huDate,
  loadCompany,
  newBrandedPdf,
} from "./branding";

/**
 * Megrendelő (order form) for a campaign, ready for the client to sign —
 * the same structure as the agency order template we used to receive
 * (memo block, order lines, client's responsibility, signature), with
 * MINTA MÉDIA's letterhead and DOOH terms instead of rooftop ones (no
 * electricity/production lines; creative spec and plays per day instead).
 *
 * The signed copy comes back as an upload on the campaign (Kampányok).
 */

/** Payment term on our invoices (see attemptIssueInvoice). */
const PAYMENT_TERM_DAYS = 15;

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
  // An agency sends its own order (uploaded on the campaign); ours is for direct clients only.
  if (campaign.client.isAgency) {
    throw new OrderNotAvailableError("Ügynökségi ügyfélnél nincs saját megrendelő: az ügynökségét töltse fel.");
  }

  const company = await loadCompany();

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

  const { doc, left, width, finish } = newBrandedPdf(`Megrendelő — ${campaign.title}`, company.name);
  const ruleY = drawLetterhead(doc, company, left, width);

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
    `MP4 (H.264 vagy H.265) videó vagy PNG/JPEG kép, álló Full HD 1080 × 1920 (opcionálisan UHD 2160 × 3840), ${campaign.network.slotDurationSec} mp, hang nélkül. ` +
      "Részletek: MINTA MÉDIA anyagleadási specifikáció. Több kreatív esetén körbeforgásban.",
  );
  // Our own order form never carries an agency fee (that only comes with an
  // agency's order): the client transfers the full advertising fee.
  const periodFee = isPeriodFee(campaign);
  row(
    "Hirdetési díj:",
    periodFee
      ? `${formatMoney(campaign.priceMinor)} + Áfa / időszak, az összes felsorolt képernyőre együtt. ` +
          "Lemondás esetén a lefutott napokkal arányos."
      : `${formatMoney(campaign.priceMinor)} + Áfa / hónap, az összes felsorolt képernyőre együtt. ` +
          "A kezdő, záró vagy lemondási hónapban a díj a futó napokkal arányos.",
  );
  row(
    "Fizetés:",
    (periodFee
      ? `Forintban, átutalással, előre: a számlát a kampány indulásakor állítjuk ki, ${PAYMENT_TERM_DAYS} napos fizetési határidővel; ` +
        "ha a kampány két naptári hónapot érint, a futó napok arányában két részletben (a második a következő hónap elején). "
      : `Forintban, átutalással, havonta előre: a számlát minden hónap elején állítjuk ki a tárgyhónapra, ${PAYMENT_TERM_DAYS} napos fizetési határidővel. `) +
      "Lemondás esetén csak a lemondás napjáig lefutott napok kerülnek kiszámlázásra.",
    { gap: 1 },
  );

  doc.font("body").fontSize(10.5).text(
    `A(z) ${clientLabel}, mint Megrendelő felelősséget vállal a kreatív anyag időben történő leadásáért. ` +
      `A leadás határideje: ${CREATIVE_DEADLINE_WORKDAYS} munkanappal a kampánykezdés előtt. ` +
      "A késedelmes leadás nem befolyásolja a kampány időszakát és a hirdetési díjat.",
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
  drawFooters(doc, left, width, (page, pages) => `Megrendelő azonosító: ${campaign.id} · ${page}/${pages}`);
  const buffer = await finish();

  const safe = campaign.title.replace(/[\\/:*?"<>|]/g, "-");
  const filename = `Megrendelő — ${safe}.pdf`;
  const asciiFilename = `megrendelo-${campaign.id}.pdf`;
  return { buffer, filename, asciiFilename };
}
