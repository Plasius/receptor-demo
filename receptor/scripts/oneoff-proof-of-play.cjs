// One-off client proof-of-play PDF for a finished campaign, from a per-screen TSV pulled
// from production (listNumber, assetId, address, plays, errors, hours). Stolen screens are
// already left out of the TSV. Usage:
//   node scripts/oneoff-proof-of-play.cjs <rows.tsv> <out.pdf>
// Look: navy header like the „Igazoló PPT”, official logo, KPI row, per-site table.
const fs = require("node:fs");
const path = require("node:path");
const PDFDocument = require("pdfkit");

const [, , tsvPath, outPath] = process.argv;
const root = path.join(__dirname, "..");
const FONT = path.join(root, "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf");
const BOLD = path.join(root, "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");
const LOGO_DARK = path.join(root, "public/brand/logo-on-dark.png");

const NAVY = "#1B1C3A", PANEL = "#272A4D", INK = "#1C1E3B", GREY = "#6B6E84", FAINT = "#8E90AE", CARD = "#F3F3F7";
const ACCENTS = ["#7B3FE4", "#E23C8C", "#F39A2B", "#1FB5A5"];

const campaign = {
  title: "Novastream november",
  client: "AgencyOne Outdoor Expert Zrt.",
  advertiser: "Novastream",
  period: "2026. november 1. – november 15.",
  days: 15,
  network: "Demo Box",
  spot: "1 spot (10 mp) a 6 × 10 mp-es loopban",
  minPerDay: 1440,
};

const rows = fs.readFileSync(tsvPath, "utf8").trim().split("\n")
  .filter((l) => /^\d/.test(l))
  .map((l) => {
    const [nr, asset, address, plays, errors] = l.split("\t");
    const delivered = Number(plays) - Number(errors);
    return { nr: Number(nr), asset, address: address.replace(/^\d{4} Budapest, /, ""), district: address.slice(0, 4), delivered };
  });

const expectedPerSite = campaign.minPerDay * campaign.days;
const totalDelivered = rows.reduce((s, r) => s + r.delivered, 0);
const totalExpected = expectedPerSite * rows.length;
const hu = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const pct = (r) => `${(r * 100).toFixed(1).replace(".", ",")}%`;

const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Lejátszási igazolás — ${campaign.title}`, Author: "Minta Média Kft." } });
doc.registerFont("r", FONT);
doc.registerFont("b", BOLD);
doc.pipe(fs.createWriteStream(outPath));
const W = 595.28, M = 40;

// ── Navy header ─────────────────────────────────────────────────────────
doc.rect(0, 0, W, 212).fill(NAVY);
ACCENTS.forEach((c, i) => doc.rect((i * W) / 4, 212, W / 4, 4).fill(c));
doc.image(LOGO_DARK, M, 24, { height: 58 });
doc.fillColor("#B9BBD6").font("r").fontSize(9).text("LEJÁTSZÁSI IGAZOLÁS  ·  PROOF OF PLAY", M, 98, { characterSpacing: 0.6 });
doc.fillColor("#FFFFFF").font("b").fontSize(26).text(campaign.title, M, 113, { width: W - 2 * M });
doc.fillColor("#DADCEB").font("r").fontSize(10.5)
  .text(`Megrendelő: ${campaign.client}  ·  Hirdető: ${campaign.advertiser}`, M, 160)
  .text(`Időszak: ${campaign.period}  ·  Hálózat: ${campaign.network}`, M, 175)
  .text(`Megjelenés: ${campaign.spot}`, M, 190);

// ── KPI cards ───────────────────────────────────────────────────────────
const kpis = [
  ["Helyszín", String(rows.length)],
  ["Vállalt minimum", hu(totalExpected)],
  ["Lejátszva", hu(totalDelivered)],
  ["Teljesítés", pct(totalDelivered / totalExpected)],
];
const cardW = (W - 2 * M - 3 * 10) / 4;
kpis.forEach(([label, value], i) => {
  const x = M + i * (cardW + 10), y = 230;
  doc.roundedRect(x, y, cardW, 58, 6).fill(CARD);
  doc.rect(x, y + 10, 3, 38).fill(ACCENTS[i]);
  doc.fillColor(INK).font("b").fontSize(17).text(value, x + 12, y + 12, { width: cardW - 16 });
  doc.fillColor(GREY).font("r").fontSize(8.5).text(label, x + 12, y + 37, { width: cardW - 16 });
});

// ── Per-site table ──────────────────────────────────────────────────────
let y = 302;
doc.fillColor(INK).font("b").fontSize(11).text("Helyszínenkénti lejátszások", M, y);
y += 20;
const cols = [
  { k: "#", x: M, w: 22, a: "left" },
  { k: "Helyszín", x: M + 24, w: 222, a: "left" },
  { k: "Képernyő", x: M + 248, w: 70, a: "left" },
  { k: "Vállalt", x: M + 318, w: 60, a: "right" },
  { k: "Lejátszva", x: M + 380, w: 66, a: "right" },
  { k: "Teljesítés", x: M + 448, w: 66, a: "right" },
];
doc.rect(M, y - 4, W - 2 * M, 18).fill(NAVY);
doc.fillColor("#FFFFFF").font("b").fontSize(8);
cols.forEach((c) => doc.text(c.k, c.x + 4, y + 1, { width: c.w - 4, align: c.a, lineBreak: false }));
y += 16;
const rowH = 15.4;
rows.forEach((r, i) => {
  if (i % 2 === 0) doc.rect(M, y - 3, W - 2 * M, rowH).fill(CARD);
  const ratio = r.delivered / expectedPerSite;
  const cells = [String(i + 1).padStart(2, "0"), `${r.address} (${r.district})`, r.asset, hu(expectedPerSite), hu(r.delivered), pct(ratio)];
  cells.forEach((v, j) => {
    const c = cols[j];
    doc.fillColor(j === 5 ? (ratio >= 0.97 ? "#1a7f37" : "#B7791F") : j === 0 ? FAINT : INK)
      .font(j === 1 ? "r" : j >= 4 ? "b" : "r").fontSize(8.3)
      .text(v, c.x + 4, y + 1.5, { width: c.w - 4, align: c.a, lineBreak: false, ellipsis: true });
  });
  y += rowH;
});
doc.moveTo(M, y + 1).lineTo(W - M, y + 1).lineWidth(0.8).strokeColor(NAVY).stroke();
y += 6;
doc.fillColor(INK).font("b").fontSize(8.6);
[["Összesen", 1], [hu(totalExpected), 3], [hu(totalDelivered), 4], [pct(totalDelivered / totalExpected), 5]].forEach(([v, j]) => {
  const c = cols[j];
  doc.text(v, c.x + 4, y, { width: c.w - 4, align: c.a, lineBreak: false });
});
y += 18;

// ── Notes ───────────────────────────────────────────────────────────────
doc.fillColor(GREY).font("r").fontSize(7.6);
const notes = [
  `Vállalt minimum: napi ${hu(campaign.minPerDay)} lejátszás képernyőnként (${campaign.spot}), a kampány ${campaign.days} napjára ${hu(expectedPerSite)} helyszínenként. ` +
    "Ha a loopban kevesebb hirdetés fut, a loop rövidebb, és a spot ennél gyakrabban jelenik meg — ezért lehet a teljesítés 100% felett.",
  "Lejátszva: a képernyők által óránként jelentett, sikeres lejátszások száma; a hibásan lejátszottak nincsenek benne. A kijelzők a nap 24 órájában működnek, budapesti idő szerint.",
  "A Dió utca 49. helyszín 2026. november 3-án kezdte meg a működést, ezért ott kevesebb nap jutott a kampányra.",
];
notes.forEach((n) => { doc.text(n, M, y, { width: W - 2 * M }); y = doc.y + 3; });

// ── Footer ──────────────────────────────────────────────────────────────
doc.rect(0, 812, W, 30).fill(NAVY);
doc.fillColor(FAINT).font("r").fontSize(7.5)
  .text("Minta Média Kft. · Digitális kültéri reklám · sales@example.com", M, 823, { lineBreak: false })
  .text(`Készült: ${new Date().toLocaleDateString("hu-HU")}`, W - M - 150, 823, { width: 150, align: "right", lineBreak: false });
doc.end();
console.log(JSON.stringify({ sites: rows.length, totalExpected, totalDelivered, ratio: totalDelivered / totalExpected }));
