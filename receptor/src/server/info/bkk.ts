import "server-only";
import { cached, fetchJson } from "./cache";

/**
 * Public transport disruptions near a screen, from BKK FUTÁR (OneBusAway-style
 * API at go.bkk.hu — opendata.bkk.hu keys are not accepted on futar.bkk.hu). Only problems are shown —
 * no departures: the stops within 300 m of the screen are found from its
 * coordinates, and the alerts BKK attaches to those stops (and the lines
 * serving them) become the panel. No alert, no panel. Attribution "BKK".
 */
const BASE = "https://go.bkk.hu/api/query/v1/ws/otp/api/where";
const STOP_RADIUS_M = 300;
const MAX_STOPS = 4;
const MAX_ALERTS = 3;
/** On-air text length; BKK descriptions run to several sentences. */
const MAX_TEXT = 160;
const STOPS_TTL_MS = 24 * 60 * 60 * 1000;
const ALERTS_TTL_MS = 5 * 60 * 1000;
const MAX_STALE_MS = 30 * 60 * 1000;

export type TransitAlert = {
  id: string;
  /** BKK's short category, e.g. "megállóáthelyezés", "terelés", "pótlóbusz". */
  title: string;
  /** What actually happens, plain text, cut to fit the screen. Null when BKK gives only the title. */
  description: string | null;
  /** Affected lines near this screen, for the coloured line badges. */
  routes: { name: string; type: string; color: string | null; textColor: string | null }[];
  start: string | null; // ISO
  end: string | null; // ISO
};

export type TransitAlertsInfo = { alerts: TransitAlert[] };

type Translated = string | { translations?: Record<string, string>; someTranslation?: string } | undefined;

type StopsResponse = { data?: { list?: { id: string; name: string; lat: number; lon: number }[] } };
type StopResponse = {
  data?: {
    references?: {
      alerts?: Record<
        string,
        { id?: string; start?: number; end?: number; header?: Translated; description?: Translated; routeIds?: string[] }
      >;
      routes?: Record<string, { shortName?: string; type?: string; color?: string; textColor?: string }>;
    };
  };
};

function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

const hex = (c: string | undefined) => (c && /^[0-9a-f]{6}$/i.test(c) ? `#${c}` : null);

/** BKK texts come either plain or as {translations: {hu, en}}; Hungarian first. */
export function huText(t: Translated): string | null {
  if (!t) return null;
  if (typeof t === "string") return t.trim() || null;
  return (t.translations?.hu ?? t.someTranslation ?? Object.values(t.translations ?? {})[0] ?? "").trim() || null;
}

/** Shortens at a word boundary, preferring a sentence end. */
export function clip(s: string | null, max = MAX_TEXT): string | null {
  if (!s || s.length <= max) return s;
  const cut = s.slice(0, max);
  const sentence = cut.lastIndexOf(". ");
  if (sentence > max * 0.5) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** Alert texts may carry HTML; the screen shows plain text only. */
function plain(s: string | null): string | null {
  if (!s) return null;
  return (
    s
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim() || null
  );
}

async function nearbyStops(apiKey: string, lat: number, lon: number) {
  return cached(`bkk:stops:${lat.toFixed(4)},${lon.toFixed(4)}`, STOPS_TTL_MS, STOPS_TTL_MS * 7, async () => {
    const res = (await fetchJson(
      `${BASE}/stops-for-location.json?lat=${lat}&lon=${lon}&radius=${STOP_RADIUS_M}&version=3&key=${encodeURIComponent(apiKey)}`,
    )) as StopsResponse;
    return (res.data?.list ?? [])
      .map((s) => ({ id: s.id, distance: distanceM({ lat, lon }, s) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, MAX_STOPS)
      .map((s) => s.id);
  });
}

/** Pure: the alerts of one stop response that are in effect at `now`. */
export function parseStopAlerts(res: StopResponse, now: number): TransitAlert[] {
  const routes = res.data?.references?.routes ?? {};
  return Object.entries(res.data?.references?.alerts ?? {}).flatMap(([key, a]) => {
    if (a.start && a.start * 1000 > now) return [];
    if (a.end && a.end * 1000 < now) return [];
    const title = plain(huText(a.header));
    if (!title) return [];
    return [
      {
        id: a.id ?? key,
        title,
        description: clip(plain(huText(a.description))),
        routes: (a.routeIds ?? []).flatMap((id) => {
          const r = routes[id];
          return r?.shortName
            ? [{ name: r.shortName, type: r.type ?? "BUS", color: hex(r.color), textColor: hex(r.textColor) }]
            : [];
        }),
        start: a.start ? new Date(a.start * 1000).toISOString() : null,
        end: a.end ? new Date(a.end * 1000).toISOString() : null,
      },
    ];
  });
}

/** Disruptions affecting the stops within 300 m of a screen; null without coordinates, stops or alerts. */
export async function getTransitAlerts(
  apiKey: string,
  lat: number | null,
  lon: number | null,
): Promise<TransitAlertsInfo | null> {
  if (lat === null || lon === null) return null;
  const stopIds = await nearbyStops(apiKey, lat, lon);
  if (!stopIds || stopIds.length === 0) return null;

  const result = await cached(`bkk:alerts:${stopIds.join(",")}`, ALERTS_TTL_MS, MAX_STALE_MS, async () => {
    const now = Date.now();
    const responses = (await Promise.all(
      stopIds.map((id) =>
        fetchJson(
          `${BASE}/arrivals-and-departures-for-stop.json?stopId=${encodeURIComponent(id)}&minutesBefore=0&minutesAfter=30&includeReferences=true&version=3&key=${encodeURIComponent(apiKey)}`,
        ),
      ),
    )) as StopResponse[];
    const byId = new Map<string, TransitAlert>();
    for (const res of responses) {
      for (const alert of parseStopAlerts(res, now)) {
        const seen = byId.get(alert.id);
        if (!seen) byId.set(alert.id, alert);
        else
          for (const r of alert.routes) if (!seen.routes.some((x) => x.name === r.name)) seen.routes.push(r);
      }
    }
    return { alerts: [...byId.values()].slice(0, MAX_ALERTS) };
  });
  return result && result.alerts.length > 0 ? result : null;
}
