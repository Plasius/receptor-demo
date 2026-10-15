import { z } from "zod";

/**
 * Info screen ("infó képernyő"): a house creative the player draws itself from
 * a built-in template plus a small live data feed (GET /api/player/info),
 * instead of playing a file. It is stored as an ordinary MediaAsset so it can
 * be booked, rotated, logged and hashed exactly like a video — only its
 * `mediaType` differs, and its "file" is the template config below.
 */
export const INFO_MEDIA_TYPE = "info";
export const INFO_MIME_TYPE = "application/vnd.receptor.info+json";

/**
 * Players that can render info screens send this in `X-Player-Capabilities`.
 * Older builds treat any unknown mediaType as video and would show black, so
 * they are served the network's house creative in that slot instead.
 */
export const INFO_CAPABILITY = "info-v1";

/** Where the info screen's QR code always points (our own site). */
export const INFO_QR_URL = "https://example.com";

/** Info screens are drawn by the player at any resolution; these are nominal (portrait Full HD) for listings. */
export const INFO_NOMINAL_WIDTH = 1080;
export const INFO_NOMINAL_HEIGHT = 1920;

export const INFO_PANELS = ["day", "weather", "airQuality", "transitAlerts", "qr"] as const;
export type InfoPanel = (typeof INFO_PANELS)[number];

export const INFO_PANEL_LABELS: Record<InfoPanel, string> = {
  day: "Dátum és névnap",
  weather: "Időjárás",
  airQuality: "Levegőminőség",
  transitAlerts: "BKK forgalmi zavarok a közelben (csak ha van)",
  qr: "QR-kód a example.com-ra (hirdetés)",
};

export const infoConfigSchema = z.object({
  template: z.literal("budapest-info"),
  version: z.literal(1),
  title: z.string().trim().min(1).max(40),
  panels: z.array(z.enum(INFO_PANELS)).min(1),
  /** Our own link (INFO_QR_URL). Drawn in a band labelled "Hirdetés", apart from the public data. */
  qr: z
    .object({
      url: z.string().url().max(300),
      label: z.string().trim().min(1).max(60),
    })
    .nullable(),
});
export type InfoConfig = z.infer<typeof infoConfigSchema>;

export function hasCapability(header: string | null, capability: string): boolean {
  return (header ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .includes(capability);
}
