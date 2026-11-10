import "server-only";
import { prisma } from "@/server/db/client";
import { computePlaysPerHourPerSlot } from "@/server/signage/queries";
import {
  BRAND,
  CREATIVE_DEADLINE_WORKDAYS,
  INK,
  MUTED,
  drawFooters,
  drawLetterhead,
  gradient,
  huDate,
  loadCompany,
  newBrandedPdf,
} from "./branding";

/**
 * Anyagleadási specifikáció — what a client's creative must look like, sent
 * with the megrendelő. Full HD portrait is required, UHD optional; loop and
 * slot figures come from the network so the sheet never drifts from playout.
 */

const FHD = { w: 1080, h: 1920 };
const UHD = { w: 2160, h: 3840 };
/** Safe zone: important content keeps this share of the screen from every edge. */
const SAFE = 0.05;
const MAX_VIDEO_MB = 200;
const MAX_IMAGE_MB = 20;

export async function generateCreativeSpecPdf(): Promise<{ buffer: Buffer; filename: string; asciiFilename: string }> {
  const [company, networks] = await Promise.all([
    loadCompany(),
    prisma.network.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { locations: true } } } }),
  ]);
  // Loop figures from the network with the most screens (the one most clients buy).
  const net = [...networks].sort((a, b) => b._count.locations - a._count.locations)[0] ?? {
    name: "MINTA MÉDIA",
    slotCount: 6,
    slotDurationSec: 10,
  };
  const slotSec = net.slotDurationSec;
  const loopSec = net.slotCount * slotSec;
  const playsPerDay = computePlaysPerHourPerSlot(net.slotCount, slotSec) * 24;

  const { doc, left, width, finish } = newBrandedPdf("Anyagleadási specifikáció", company.name);
  const ruleY = drawLetterhead(doc, company, left, width);
  // One page by design: the footer sits below this, so the body may use a little more of the page.
  doc.page.margins.bottom = 40;

  // ── Title ────────────────────────────────────────────────────────────
  doc.fillColor(INK).font("bold").fontSize(18).text("ANYAGLEADÁSI SPECIFIKÁCIÓ", left, ruleY + 22);
  doc
    .font("body")
    .fontSize(10)
    .fillColor(MUTED)
    .text(`Digitális (DOOH) képernyők — ${net.name} hálózat · ${huDate(new Date())}`);

  // ── Screen diagram (right) ───────────────────────────────────────────
  const dW = 104;
  const dH = (dW * 16) / 9;
  const dX = left + width - dW - 6;
  const dY = ruleY + 82;
  doc.roundedRect(dX - 6, dY - 6, dW + 12, dH + 12, 8).lineWidth(1).strokeColor(INK).stroke();
  doc.rect(dX, dY, dW, dH).fill("#F4F1EC");
  doc
    .rect(dX + dW * SAFE, dY + dH * SAFE, dW * (1 - 2 * SAFE), dH * (1 - 2 * SAFE))
    .dash(3, { space: 2 })
    .lineWidth(0.8)
    .strokeColor(BRAND[0])
    .stroke()
    .undash();
  doc.font("bold").fontSize(10).fillColor(INK).text("9:16", dX, dY + dH / 2 - 22, { width: dW, align: "center" });
  doc.font("body").fontSize(8).text(`${FHD.w} × ${FHD.h}`, dX, doc.y + 2, { width: dW, align: "center" });
  doc.fillColor(MUTED).text(`(UHD: ${UHD.w} × ${UHD.h})`, dX, doc.y, { width: dW, align: "center" });
  doc.fontSize(7).fillColor(BRAND[0]).text("biztonsági zóna (5%)", dX, dY + dH * SAFE + 3, {
    width: dW,
    align: "center",
  });

  // ── Sections (left column, beside the diagram) ───────────────────────
  const colW = width - dW - 34;
  doc.y = ruleY + 76;
  const section = (title: string) => {
    doc.moveDown(0.35);
    const y = doc.y;
    doc.rect(left, y + 3, 3, 11).fill(gradient(doc, left, left + 3));
    doc.font("bold").fontSize(12).fillColor(INK).text(title, left + 10, y, { width: colW });
    doc.moveDown(0.35);
  };
  const row = (label: string, value: string, w = colW) => {
    const y = doc.y;
    doc.font("bold").fontSize(8.6).fillColor(INK).text(label, left, y, { width: 98 });
    doc.font("body").text(value, left + 98, y, { width: w - 98 });
    doc.moveDown(0.1);
  };

  section("1. A felület");
  row("Képernyő:", "55″-os álló (portrait) kijelző totemben és falon, 9:16, natív UHD, beltéri, 500 nit.");
  row("Lejátszás:", `0–24 órában, ${net.slotCount} × ${slotSec} mp-es hurokban (${loopSec} mp).`);
  row("Megjelenés:", `Spotonként kb. ${playsPerDay.toLocaleString("hu-HU")} megjelenés / képernyő / nap.`);
  row("Hang:", "Nincs — az üzenetnek hang nélkül is érthetőnek kell lennie.");

  section("2. Videó");
  row("Formátum:", "MP4 — H.264 vagy H.265, Main profil, normál (nem HDR) videó.");
  row("Felbontás:", `Kötelező: Full HD ${FHD.w} × ${FHD.h} (álló).\nOpcionális: UHD ${UHD.w} × ${UHD.h} (álló, a kijelzők natív felbontása).`);
  row("Képkocka:", "25 vagy 30 fps, állandó (CFR), progresszív.");
  row("Bitráta:", "Full HD: 8–12 Mbit/s · UHD: 25–35 Mbit/s.");
  row("Hossz:", `Pontosan ${slotSec},0 mp (egy slot). Eltérő hosszúságú anyagot nem tudunk lejátszani.`);
  row("Hangsáv:", "Hangsáv nélkül.");
  row("Fájlméret:", `Legfeljebb ${MAX_VIDEO_MB} MB.`);

  section("3. Állókép");
  row("Formátum:", "PNG vagy JPEG, sRGB színtér.");
  row("Felbontás:", `Full HD ${FHD.w} × ${FHD.h}, opcionálisan UHD ${UHD.w} × ${UHD.h} (álló).`);
  row("Megjelenés:", `A teljes ${slotSec} mp-es slot alatt látható.`);
  row("Fájlméret:", `Legfeljebb ${MAX_IMAGE_MB} MB.`);

  // From here on the full page width is free (below the diagram).
  doc.y = Math.max(doc.y, dY + dH + 16);

  section("4. Tervezési irányelvek");
  const bullet = (t: string) => {
    doc.font("body").fontSize(8.6).fillColor(INK).text(`•  ${t}`, left + 6, doc.y, { width: width - 6 });
    doc.moveDown(0.12);
  };
  bullet(
    `Biztonsági zóna: a logó, szöveg, ár és QR-kód legalább 5%-ra legyen minden széltől ` +
      `(Full HD-n oldalt ${Math.round(FHD.w * SAFE)} px, fent/lent ${Math.round(FHD.h * SAFE)} px).`,
  );
  bullet("Olvashatóság: legkisebb betűméret Full HD-n 48 px (UHD-n 96 px); főcím legfeljebb kb. 7 szó, 2–3 mp alatt befogadható.");
  bullet("Erős kontraszt, vastagabb betűtípusok; kerülje a vékony, apró vagy alacsony kontrasztú szöveget és a nagyon sötét képeket (beltéri, 500 nites kijelző).");
  bullet("QR-kód: legalább 300 × 300 px Full HD-n (600 × 600 px UHD-n), csendes zónával körben.");
  bullet("Villódzás: másodpercenként legfeljebb 3 villanás (fényérzékeny epilepszia).");
  bullet("Egy kampányhoz több kreatív is leadható — ezek hurkonként körbeforognak, a megadott sorrendben.");
  bullet("A reklám tartalmáért és jogszerűségéért (Grt.) a Megrendelő felel.");

  section("5. Leadás");
  row("Határidő:", `${CREATIVE_DEADLINE_WORKDAYS} munkanappal a kampánykezdés előtt.`, width);
  row("Hová:", `${company.email} — 25 MB felett letöltési linkkel (pl. WeTransfer).`, width);
  row("Fájlnév:", "Ugyfel_Kampany_FHD_v1.mp4 (UHD változat: …_UHD_v1.mp4).", width);
  row("Ellenőrzés:", "1 munkanapon belül visszaigazoljuk az anyagot, vagy jelezzük, ha javítani kell.", width);

  drawFooters(doc, left, width, (page, pages) => `${company.shortName} · anyagleadási specifikáció · ${page}/${pages}`);
  const buffer = await finish();
  return { buffer, filename: "MINTA MÉDIA anyagleadási specifikáció.pdf", asciiFilename: "anyagleadasi-specifikacio.pdf" };
}
