import "server-only";
import { getSetting } from "@/server/settings/service";
import { budapestDateParts, nameDaysOn } from "./namedays";
import { getWeather, getAirQuality, type WeatherInfo, type AirQualityInfo } from "./openweather";
import { getTransitAlerts, type TransitAlertsInfo } from "./bkk";

/** How often the player should re-fetch the feed while an info slot is in its loop. */
export const INFO_REFRESH_SEC = 60;

/**
 * Live data for one screen's info slot. A panel is null when its provider has
 * no API key configured (Beállítások) or is unreachable past the stale window
 * — the player then leaves that panel out rather than showing a placeholder.
 */
export type InfoFeed = {
  generatedAt: string;
  refreshAfterSec: number;
  day: { date: string; label: string; weekday: string; nameDays: string[] };
  weather: WeatherInfo | null;
  airQuality: AirQualityInfo | null;
  /** Only present while BKK reports a disruption at the stops near this screen. */
  transitAlerts: TransitAlertsInfo | null;
  /** Source credits the player must show (licence terms of the providers). */
  attributions: string[];
};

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

export function buildDay(now: Date): InfoFeed["day"] {
  const { year, month, day, weekday } = budapestDateParts(now);
  return {
    date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    label: `${year}. ${MONTHS_HU[month - 1]} ${day}.`,
    weekday,
    nameDays: nameDaysOn(year, month, day),
  };
}

export async function buildInfoFeed(
  location: { latitude: number | null; longitude: number | null },
  now: Date = new Date(),
): Promise<InfoFeed> {
  const [weatherKey, bkkKey] = await Promise.all([getSetting("info.openWeatherApiKey"), getSetting("info.bkkApiKey")]);

  const [weather, airQuality, transitAlerts] = await Promise.all([
    weatherKey ? getWeather(weatherKey) : null,
    weatherKey ? getAirQuality(weatherKey) : null,
    bkkKey ? getTransitAlerts(bkkKey, location.latitude, location.longitude) : null,
  ]);

  const attributions: string[] = [];
  if (transitAlerts) attributions.push("Közlekedési információ: BKK");
  if (weather || airQuality) attributions.push("Időjárás és levegő: OpenWeather");

  return {
    generatedAt: now.toISOString(),
    refreshAfterSec: INFO_REFRESH_SEC,
    day: buildDay(now),
    weather,
    airQuality,
    transitAlerts,
    attributions,
  };
}
