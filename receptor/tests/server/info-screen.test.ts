import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { nameDaysOn, budapestDateParts } from "@/server/info/namedays";
import { buildDay, buildInfoFeed } from "@/server/info/feed";
import { withoutInfoScreens } from "@/server/info/playlist";
import { hasCapability, INFO_CAPABILITY, infoConfigSchema } from "@/server/info/config";
import { clip, huText, parseStopAlerts } from "@/server/info/bkk";
import type { PlaylistMedia, PlaylistSlot } from "@/server/signage/queries";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("name days", () => {
  it("knows fixed dates", () => {
    expect(nameDaysOn(2026, 10, 6)).toContain("Brúnó");
    expect(nameDaysOn(2026, 5, 8)).toContain("Mihály");
    expect(nameDaysOn(2026, 5, 31)).toContain("Petronella");
    expect(nameDaysOn(2026, 12, 25)).toContain("Eugénia");
  });

  it("shifts the end of February in a leap year (Mátyás on the 25th)", () => {
    expect(nameDaysOn(2026, 2, 24)).toContain("Mátyás");
    expect(nameDaysOn(2028, 2, 24)).toEqual([]);
    expect(nameDaysOn(2028, 2, 25)).toContain("Mátyás");
    expect(nameDaysOn(2028, 2, 29)).toEqual(nameDaysOn(2026, 2, 28));
  });

  it("uses the Budapest calendar day, not UTC", () => {
    // 23:30 UTC on 5 Oct is already 6 Oct in Budapest (UTC+2).
    expect(budapestDateParts(new Date("2026-10-05T23:30:00Z")).day).toBe(6);
    const day = buildDay(new Date("2026-10-05T23:30:00Z"));
    expect(day.date).toBe("2026-10-06");
    expect(day.label).toBe("2026. október 6.");
    expect(day.weekday).toBe("kedd");
  });
});

describe("buildInfoFeed without API keys", () => {
  it("still has the day panel; provider panels are null and uncredited", async () => {
    const feed = await buildInfoFeed({ latitude: 47.5, longitude: 19.05 }, new Date("2026-10-06T10:00:00Z"));
    expect(feed.day.nameDays).toContain("Brúnó");
    expect(feed.weather).toBeNull();
    expect(feed.airQuality).toBeNull();
    expect(feed.transitAlerts).toBeNull();
    expect(feed.attributions).toEqual([]);
  });
});

describe("info config", () => {
  it("accepts the template with a QR band and rejects unknown panels", () => {
    expect(
      infoConfigSchema.safeParse({
        template: "budapest-info",
        version: 1,
        title: "Budapest ma",
        panels: ["day", "qr"],
        qr: { url: "https://example.com", label: "Hirdessen nálunk" },
      }).success,
    ).toBe(true);
    expect(
      infoConfigSchema.safeParse({ template: "budapest-info", version: 1, title: "x", panels: ["departures"], qr: null })
        .success,
    ).toBe(false);
  });

  it("reads the capability header case- and space-insensitively", () => {
    expect(hasCapability("screenshot, INFO-V1", INFO_CAPABILITY)).toBe(true);
    expect(hasCapability(null, INFO_CAPABILITY)).toBe(false);
  });
});

describe("withoutInfoScreens (players without info-v1)", () => {
  const media = (id: string, mediaType: string): PlaylistMedia => ({
    id,
    url: `/api/player/media/${id}`,
    contentHash: `sha256:${id}`,
    mimeType: "x",
    sizeBytes: 1,
    mediaType,
    durationSec: 10,
    widthPx: 1,
    heightPx: 1,
  });
  const slot = (over: Partial<PlaylistSlot>): PlaylistSlot => ({
    slotIndex: 0,
    startOffsetSec: 0,
    durationSec: 10,
    kind: "direct",
    bookingId: "b1",
    campaignId: null,
    media: null,
    mediaRotation: [],
    mediaRotationLoops: 0,
    ...over,
  });

  it("leaves out a slot that only has the info screen and packs the rest", () => {
    const out = withoutInfoScreens([
      slot({ media: media("i", "info") }),
      { ...slot({ media: media("v", "video") }), slotIndex: 1, startOffsetSec: 10 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ slotIndex: 1, startOffsetSec: 0 });
  });

  it("drops the info item from a rotation and keeps the rest", () => {
    const v1 = media("v1", "video");
    const v2 = media("v2", "video");
    const [s] = withoutInfoScreens([
      slot({ media: media("i", "info"), mediaRotation: [media("i", "info"), v1, v2], mediaRotationLoops: 2 }),
    ]);
    expect(s.kind).toBe("direct");
    expect(s.media?.id).toBe("v1");
    expect(s.mediaRotation.map((m) => m.id)).toEqual(["v1", "v2"]);
    expect(s.mediaRotationLoops).toBe(2);
  });

  it("leaves ordinary slots untouched", () => {
    const original = slot({ media: media("v", "video") });
    expect(withoutInfoScreens([original])[0]).toEqual(original);
  });
});

describe("BKK alerts parsing", () => {
  const now = Date.parse("2026-10-06T10:00:00Z");
  const sec = (iso: string) => Date.parse(iso) / 1000;

  it("keeps alerts in effect now, in Hungarian, as plain text, with their line badges", () => {
    const alerts = parseStopAlerts(
      {
        data: {
          references: {
            routes: { BKK_3060: { shortName: "4", type: "TRAM", color: "FFD800", textColor: "000000" } },
            alerts: {
              A1: {
                id: "A1",
                start: sec("2026-10-01T00:00:00Z"),
                end: sec("2026-10-10T00:00:00Z"),
                header: { translations: { hu: "<b>Villamospótló</b> busz", en: "Replacement bus" } },
                routeIds: ["BKK_3060"],
              },
              FUTURE: { start: sec("2026-11-01T00:00:00Z"), header: "Később" },
              OVER: { end: sec("2026-10-01T00:00:00Z"), header: "Lejárt" },
            },
          },
        },
      },
      now,
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toBe("Villamospótló busz");
    expect(alerts[0].description).toBeNull();
    expect(alerts[0].routes).toEqual([{ name: "4", type: "TRAM", color: "#FFD800", textColor: "#000000" }]);
  });

  it("falls back across translation shapes", () => {
    expect(huText("plain")).toBe("plain");
    expect(huText({ someTranslation: "egy" })).toBe("egy");
    expect(huText({ translations: { en: "only en" } })).toBe("only en");
    expect(huText(undefined)).toBeNull();
  });

  it("an empty response means no panel", () => {
    expect(parseStopAlerts({}, now)).toEqual([]);
  });
});

describe("clip", () => {
  it("prefers a sentence end, else a word boundary", () => {
    const first = "A 15-ös busz Gyöngyösi utca M irányú megállóját áthelyezték a Victor Hugo utcába.";
    const long = `${first} Az építkezés várhatóan jövő év tavaszáig tart, addig a buszok kerülővel közlekednek.`;
    expect(clip(long, 120)).toBe(first);
    expect(clip("szó ".repeat(60), 50)).toMatch(/…$/);
    expect(clip("rövid", 50)).toBe("rövid");
  });
});
