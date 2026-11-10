import "server-only";
import { z } from "zod";
import { sendMail } from "@/server/mail/send";
import { getSetting } from "@/server/settings/service";
import { logger } from "@/server/logger";

/**
 * Offer requests from the order form on example.com (blog pages). The website is static,
 * so the form posts here (POST /api/public/offer-request) and the request is e-mailed to
 * `offerRequest.recipients` (default sales@example.com) with Reply-To set to the visitor.
 * Nothing is stored apart from the usual mail audit row.
 *
 * Public and unauthenticated, so: a honeypot field, a minimum fill time, strict lengths,
 * and a per-IP and global hourly cap (in memory — a restart only resets the counters).
 */

export const DEFAULT_OFFER_RECIPIENT = "sales@example.com";
const PER_IP_PER_HOUR = 5;
const GLOBAL_PER_HOUR = 30;
const MIN_FILL_MS = 3000;

const text = (max: number) => z.string().trim().max(max);

export const offerRequestSchema = z.object({
  ceg: text(200).min(1),
  nev: text(200).min(1),
  email: z.string().trim().max(200).email(),
  telefon: text(60).optional().default(""),
  helyszin: text(100).optional().default(""),
  keruletek: text(200).optional().default(""),
  kezdes: text(20).optional().default(""),
  idotartam: text(60).optional().default(""),
  megjegyzes: text(4000).optional().default(""),
  oldal: text(300).optional().default(""),
  /** Honeypot: hidden on the page, so only bots fill it in. */
  weboldal: z.string().optional().default(""),
  /** Milliseconds between page load and submit, measured by the page. */
  kitoltesMs: z.number().optional(),
});
export type OfferRequest = z.infer<typeof offerRequestSchema>;

export type OfferResult = { ok: true } | { ok: false; status: number; error: string };

const hits = new Map<string, number[]>();
let globalHits: number[] = [];

/** True when this IP (and the whole form) is still under the hourly cap; records the hit. */
export function underRateLimit(ip: string, now = Date.now()): boolean {
  const hourAgo = now - 60 * 60 * 1000;
  globalHits = globalHits.filter((t) => t > hourAgo);
  const mine = (hits.get(ip) ?? []).filter((t) => t > hourAgo);
  if (mine.length >= PER_IP_PER_HOUR || globalHits.length >= GLOBAL_PER_HOUR) {
    hits.set(ip, mine);
    return false;
  }
  mine.push(now);
  hits.set(ip, mine);
  globalHits.push(now);
  return true;
}

export function resetOfferRateLimit(): void {
  hits.clear();
  globalHits = [];
}

export async function offerRecipients(): Promise<string[]> {
  const raw = (await getSetting("offerRequest.recipients"))?.trim();
  const list = (raw || DEFAULT_OFFER_RECIPIENT)
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : [DEFAULT_OFFER_RECIPIENT];
}

/** Strips line breaks from values that go into a header-like line of the mail. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");

export function offerMailText(r: OfferRequest): string {
  const where = r.helyszin === "Kiválasztott kerületek" && r.keruletek ? `Kiválasztott kerületek: ${oneLine(r.keruletek)}` : oneLine(r.helyszin || "–");
  return [
    "Új ajánlatkérés érkezett a example.com weboldalról.",
    "",
    `Cég: ${oneLine(r.ceg)}`,
    `Kapcsolattartó: ${oneLine(r.nev)}`,
    `E-mail: ${oneLine(r.email)}`,
    `Telefon: ${oneLine(r.telefon) || "–"}`,
    `Helyszínek: ${where}`,
    `Kezdés: ${oneLine(r.kezdes) || "egyeztetendő"}`,
    `Időtartam: ${oneLine(r.idotartam) || "–"}`,
    "",
    "Megjegyzés:",
    r.megjegyzes || "–",
    "",
    `Oldal: ${oneLine(r.oldal) || "–"}`,
    "",
    "Erre a levélre válaszolva közvetlenül az ajánlatkérőnek ír.",
  ].join("\n");
}

export async function handleOfferRequest(body: unknown, ip: string): Promise<OfferResult> {
  const parsed = offerRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, status: 422, error: "Kérjük, töltse ki a cégnevet, a nevet és egy érvényes e-mail-címet." };
  const r = parsed.data;
  // Bots: answer as if it went out, so they learn nothing, but send nothing.
  if (r.weboldal.trim() !== "" || (r.kitoltesMs !== undefined && r.kitoltesMs < MIN_FILL_MS)) {
    logger.info({ ip }, "ajánlatkérés: robotnak tűnik, nem küldve");
    return { ok: true };
  }
  if (!underRateLimit(ip)) return { ok: false, status: 429, error: "Túl sok kérés érkezett. Kérjük, próbálja újra később, vagy írjon a sales@example.com címre." };

  const sent = await sendMail(
    {
      to: await offerRecipients(),
      subject: `Ajánlatkérés – ${oneLine(r.ceg)}`.slice(0, 200),
      text: offerMailText(r),
      replyTo: oneLine(r.email),
    },
    { type: "OfferRequest", id: "website" },
  );
  if (!sent) return { ok: false, status: 502, error: "Az üzenetet most nem sikerült elküldeni. Kérjük, írjon a sales@example.com címre, vagy hívjon minket." };
  return { ok: true };
}
