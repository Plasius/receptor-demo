import "server-only";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import PptxGenJS from "pptxgenjs";
import { prisma } from "@/server/db/client";
import { readProofPhoto } from "@/server/proof-photos/drive";
import { addDays, budapestDay } from "@/lib/budapest-time";
import { fileNamePart } from "@/lib/proof-photos";

/**
 * The client's igazoló deck for one campaign (user, 2026-11-04), modelled on
 * „Igazolo_Novastream_2026_november”: an A4-landscape cover with
 * the campaign and its numbered site list, then two site photos per page.
 * Sizes are in inches on an 11.69 × 8.27 page (the sample's 1169 × 827 px / 100).
 */

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FONT = "Poppins";
const NAVY = "1B1C3A";
const PANEL = "272A4D";
const INK = "1C1E3B";
const GREY = "6B6E84";
const FAINT = "8E90AE";
const CARD = "F3F3F7";
/** The four brand accents, cycled for bars, dots and number badges. */
const ACCENTS = ["7B3FE4", "E23C8C", "F39A2B", "1FB5A5"];
const MONTHS = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
const FOOTER_CONTACT = "Minta Média Kft. · Digitális in-store reklám · sales@example.com";

/** "2026. november 1. – november 14." (the year again only when it changes). */
export function proofPeriod(start: Date, lastDay: Date): string {
  const a = `${start.getUTCFullYear()}. ${MONTHS[start.getUTCMonth()]} ${start.getUTCDate()}.`;
  const b = `${lastDay.getUTCFullYear() !== start.getUTCFullYear() ? `${lastDay.getUTCFullYear()}. ` : ""}${MONTHS[lastDay.getUTCMonth()]} ${lastDay.getUTCDate()}.`;
  return `${a} – ${b}`;
}

/** Width and height of a JPEG (from its SOF marker), or null. */
function jpegSize(b: Buffer): { w: number; h: number } | null {
  let p = 2;
  while (p + 9 < b.length && b[p] === 0xff) {
    const marker = b[p + 1];
    const len = b.readUInt16BE(p + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: b.readUInt16BE(p + 5), w: b.readUInt16BE(p + 7) };
    }
    p += 2 + len;
  }
  return null;
}

/** The photo as a JPEG at most 1600 px high, so the deck stays a few MB. */
function shrink(bytes: Buffer): Promise<Buffer> {
  return new Promise((resolve) => {
    const child = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vf", "scale=-2:'min(1600,ih)'", "-q:v", "4", "-f", "mjpeg", "pipe:1"]);
    const out: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.on("error", () => resolve(bytes));
    child.on("close", (code) => resolve(code === 0 && out.length ? Buffer.concat(out) : bytes));
    child.stdin.on("error", () => {});
    child.stdin.end(bytes);
  });
}

function dataUri(mime: string, bytes: Buffer): string {
  return `${mime};base64,${bytes.toString("base64")}`;
}

/** Runs fn over items, at most `limit` at a time (Drive reads and ffmpeg in parallel, not all at once). */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export type ExportProgress = (done: number, total: number) => void;

export async function buildProofDeck(
  campaignId: string,
  now = new Date(),
  onProgress: ExportProgress = () => {},
): Promise<{ buffer: Buffer; filename: string } | null> {
  const c = await prisma.campaign.findFirst({
    where: { id: campaignId, partnerId: null },
    include: {
      client: true,
      network: true,
      screens: { include: { location: true } },
      proofPhotos: true,
    },
  });
  if (!c) return null;

  const address = (l: { address: string | null; name: string }) => l.address ?? l.name;
  const sites = c.screens
    .map((s) => ({ location: s.location, photo: c.proofPhotos.find((p) => p.locationId === s.locationId) ?? null }))
    .sort((a, b) => address(a.location).localeCompare(address(b.location), "hu"));
  const lastDay = addDays(c.endDate, -1);
  const period = proofPeriod(c.startDate, lastDay);
  const spot = `1 spot (${c.network.slotDurationSec} mp)`;
  const pages = 1 + Math.ceil(sites.length / 2);
  const made = budapestDay(now);

  // Photos first, four at a time (reading from Drive and shrinking is the slow part), with progress.
  const withPhoto = sites.filter((s) => s.photo).length;
  let read = 0;
  onProgress(0, withPhoto);
  const shrunk = await mapLimit(sites, 4, async (s) => {
    if (!s.photo) return null;
    const bytes = await shrink(await readProofPhoto(s.photo));
    onProgress(++read, withPhoto);
    return bytes;
  });

  const logoDark = dataUri("image/png", await readFile(path.join(process.cwd(), "public/brand/logo-on-dark.png")));
  const logoLight = dataUri("image/png", await readFile(path.join(process.cwd(), "public/brand/logo-on-light.png")));
  // The official logo (public/brand/logo_*.svg, rendered to PNG): 783 × 573.38.
  const LOGO_RATIO = 573.38 / 783;

  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "A4L", width: 11.69, height: 8.27 });
  pptx.layout = "A4L";
  pptx.author = "Minta Média Kft.";
  // Titled by the campaign, not the client: an agency campaign's client is the agency (user, 2026-11-04).
  const title = c.title;
  pptx.title = `Kampányigazolás – ${title}`;

  const gradientBar = (slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number) => {
    ACCENTS.forEach((color, i) => slide.addShape("rect", { x: x + (i * w) / 4, y, w: w / 4, h, fill: { color }, line: { color, width: 0 } }));
  };

  // ── Cover ────────────────────────────────────────────────────────────────
  const cover = pptx.addSlide();
  cover.background = { color: NAVY };
  cover.addImage({ data: logoDark, x: 0.5, y: 0.45, w: 2.15, h: 2.15 * LOGO_RATIO });
  gradientBar(cover, 0.5, 2.75, 1.67, 0.045);
  cover.addText("KAMPÁNYIGAZOLÓ RIPORT  ·  PROOF OF POSTING", { x: 0.45, y: 2.92, w: 5.8, h: 0.3, fontFace: FONT, fontSize: 11.5, color: "B9BBD6", charSpacing: 0.5 });
  cover.addText(title, { x: 0.45, y: 3.25, w: 5.9, h: 0.85, fontFace: FONT, fontSize: 40, bold: true, color: "FFFFFF", fit: "shrink" });
  cover.addText(
    [
      { text: `Kampányidőszak: ${period}`, options: { breakLine: true } },
      { text: `Hálózat: Minta Média × ${c.network.name} DOOH, Budapest`, options: { breakLine: true } },
      { text: `Megjelenés: ${spot} a ${c.network.slotCount} × ${c.network.slotDurationSec} mp-es loopban`, options: { bold: true, color: "FFFFFF" } },
    ],
    { x: 0.45, y: 4.1, w: 6.0, h: 0.95, fontFace: FONT, fontSize: 14.5, color: "DADCEB", valign: "top", paraSpaceAfter: 2 },
  );
  const stats: [string, string][] = [
    [String(sites.length), "helyszín"],
    ["1 spot", `${c.network.slotDurationSec} másodperc`],
    ["55″", "4K álló kijelző"],
  ];
  stats.forEach(([value, label], i) => {
    const x = 0.5 + i * 2.08;
    cover.addShape("rect", { x, y: 5.25, w: 0.04, h: 0.62, fill: { color: ACCENTS[i] }, line: { color: ACCENTS[i], width: 0 } });
    cover.addText(value, { x: x + 0.1, y: 5.2, w: 1.9, h: 0.42, fontFace: FONT, fontSize: 22, bold: true, color: "FFFFFF" });
    cover.addText(label, { x: x + 0.1, y: 5.58, w: 1.9, h: 0.28, fontFace: FONT, fontSize: 10, color: "B9BBD6" });
  });
  cover.addShape("roundRect", { x: 6.68, y: 0.92, w: 4.5, h: 6.43, rectRadius: 0.12, fill: { color: PANEL }, line: { color: PANEL, width: 0 } });
  cover.addText("Helyszínek", { x: 6.9, y: 1.05, w: 4, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: "FFFFFF" });
  const step = Math.min(0.247, 5.75 / Math.max(sites.length, 1));
  const listSize = step >= 0.2 ? 8.5 : Math.max(6, step * 36);
  sites.forEach((s, i) => {
    const y = 1.45 + i * step;
    const color = ACCENTS[i % 4];
    cover.addShape("ellipse", { x: 6.95, y: y + step / 2 - 0.035, w: 0.07, h: 0.07, fill: { color }, line: { color, width: 0 } });
    cover.addText(
      [
        { text: String(i + 1).padStart(2, "0"), options: { color: "C9CBE0" } },
        { text: `   ${address(s.location)}`, options: { color: "E6E7F2" } },
      ],
      { x: 7.08, y, w: 3.95, h: step, fontFace: FONT, fontSize: listSize, valign: "middle", fit: "shrink" },
    );
  });
  cover.addText(`Minta Média Kft.  ·  Készült: ${proofPeriod(made, made).split(" – ")[0]}`, { x: 0.45, y: 7.6, w: 6, h: 0.25, fontFace: FONT, fontSize: 8, color: FAINT });
  cover.addText(`1 / ${pages}`, { x: 9.69, y: 7.6, w: 1.5, h: 0.25, fontFace: FONT, fontSize: 8, color: FAINT, align: "right" });

  // ── Photo pages, two sites each ─────────────────────────────────────────
  for (let page = 0; page * 2 < sites.length; page++) {
    const slide = pptx.addSlide();
    slide.background = { color: "FFFFFF" };
    slide.addImage({ data: logoLight, x: 0.5, y: 0.36, w: 1.05, h: 1.05 * LOGO_RATIO });
    slide.addText(`Kampányigazolás – ${title}`, { x: 4.5, y: 0.38, w: 6.69, h: 0.32, fontFace: FONT, fontSize: 14, bold: true, color: INK, align: "right" });
    slide.addText(`Kampányidőszak: ${period}  ·  ${c.network.name} DOOH hálózat`, { x: 4.5, y: 0.66, w: 6.69, h: 0.26, fontFace: FONT, fontSize: 10, color: GREY, align: "right" });
    gradientBar(slide, 0.5, 1.2, 10.69, 0.03);

    for (let k = 0; k < 2; k++) {
      const i = page * 2 + k;
      const s = sites[i];
      if (!s) break;
      const cx = k === 0 ? 0.5 : 5.97;
      const cw = 5.22;
      slide.addShape("roundRect", { x: cx, y: 1.41, w: cw, h: 6.1, rectRadius: 0.12, fill: { color: CARD }, line: { color: CARD, width: 0 } });
      const box = { x: cx + 0.12, y: 1.54, w: cw - 0.24, h: 5.2 };
      const bytes = shrunk[i];
      if (bytes) {
        const size = jpegSize(bytes) ?? { w: 3, h: 4 };
        const scale = Math.min(box.w / size.w, box.h / size.h);
        const w = size.w * scale;
        const h = size.h * scale;
        slide.addImage({ data: dataUri("image/jpeg", bytes), x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h });
      } else {
        slide.addText("Még nincs igazolókép", { ...box, fontFace: FONT, fontSize: 12, color: FAINT, align: "center", valign: "middle" });
      }
      const color = ACCENTS[i % 4];
      slide.addShape("roundRect", { x: cx + 0.17, y: 7.0, w: 0.36, h: 0.27, rectRadius: 0.05, fill: { color }, line: { color, width: 0 } });
      slide.addText(String(i + 1).padStart(2, "0"), { x: cx + 0.17, y: 7.0, w: 0.36, h: 0.27, fontFace: FONT, fontSize: 9, bold: true, color: "FFFFFF", align: "center", valign: "middle" });
      slide.addText(address(s.location), { x: cx + 0.62, y: 6.9, w: cw - 0.75, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: INK, fit: "shrink" });
      // No photo date (user, 2026-12-01): it would be the upload time, which can fall after the campaign.
      slide.addText(`${spot}  ·  ${c.network.name} 0–24, 55″ DOOH kijelző`, { x: cx + 0.62, y: 7.15, w: cw - 0.75, h: 0.24, fontFace: FONT, fontSize: 8, color: GREY });
    }

    slide.addShape("line", { x: 0.5, y: 7.65, w: 10.69, h: 0, line: { color: "E3E4EC", width: 0.75 } });
    slide.addText(FOOTER_CONTACT, { x: 0.45, y: 7.7, w: 6.5, h: 0.25, fontFace: FONT, fontSize: 8, color: FAINT });
    slide.addText(`${page + 2} / ${pages}`, { x: 9.69, y: 7.7, w: 1.5, h: 0.25, fontFace: FONT, fontSize: 8, color: FAINT, align: "right" });
  }

  const buffer = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  const month = MONTHS[c.startDate.getUTCMonth()];
  return { buffer, filename: `Igazolo_${fileNamePart(title)}_${c.startDate.getUTCFullYear()}_${month}.pptx` };
}
