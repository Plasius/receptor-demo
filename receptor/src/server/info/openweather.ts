import "server-only";
import { cached, fetchJson } from "./cache";

/**
 * Weather and air quality for Budapest from OpenWeather (one key covers both
 * the current-weather, forecast and air-pollution APIs). City-level on
 * purpose: one point for the whole network keeps provider calls at a few per
 * hour regardless of screen count. Attribution "OpenWeather" is shown on air.
 */
const BUDAPEST = { lat: 47.4783, lon: 19.0720 };
const BASE = "https://api.openweathermap.org/data/2.5";
const WEATHER_TTL_MS = 15 * 60 * 1000;
const AIR_TTL_MS = 30 * 60 * 1000;
const MAX_STALE_MS = 3 * 60 * 60 * 1000;

export type WeatherInfo = {
  tempC: number;
  feelsLikeC: number;
  /** Today's remaining range from the 3-hourly forecast (next 24 h). */
  minC: number;
  maxC: number;
  description: string;
  /** OpenWeather icon code, e.g. "01d" — the player maps it to its own bundled icon set. */
  icon: string;
  sunrise: string; // ISO
  sunset: string; // ISO
};

export type AirQualityInfo = {
  /** OpenWeather AQI, 1 (good) … 5 (very poor). */
  index: number;
  label: string;
  pm25: number;
  pm10: number;
};

const AQI_LABELS = ["", "Kiváló", "Jó", "Közepes", "Rossz", "Nagyon rossz"];

type CurrentResponse = {
  main: { temp: number; feels_like: number };
  weather: { description: string; icon: string }[];
  sys: { sunrise: number; sunset: number };
};
type ForecastResponse = { list: { dt: number; main: { temp_min: number; temp_max: number } }[] };
type AirResponse = { list: { main: { aqi: number }; components: { pm2_5: number; pm10: number } }[] };

const round = (n: number) => Math.round(n);

export async function getWeather(apiKey: string): Promise<WeatherInfo | null> {
  return cached("openweather:weather", WEATHER_TTL_MS, MAX_STALE_MS, async () => {
    const q = `lat=${BUDAPEST.lat}&lon=${BUDAPEST.lon}&units=metric&lang=hu&appid=${encodeURIComponent(apiKey)}`;
    const [current, forecast] = (await Promise.all([
      fetchJson(`${BASE}/weather?${q}`),
      fetchJson(`${BASE}/forecast?${q}&cnt=8`),
    ])) as [CurrentResponse, ForecastResponse];

    const temps = [current.main.temp, ...forecast.list.flatMap((f) => [f.main.temp_min, f.main.temp_max])];
    const w = current.weather[0] ?? { description: "", icon: "" };
    return {
      tempC: round(current.main.temp),
      feelsLikeC: round(current.main.feels_like),
      minC: round(Math.min(...temps)),
      maxC: round(Math.max(...temps)),
      description: w.description,
      icon: w.icon,
      sunrise: new Date(current.sys.sunrise * 1000).toISOString(),
      sunset: new Date(current.sys.sunset * 1000).toISOString(),
    };
  });
}

export async function getAirQuality(apiKey: string): Promise<AirQualityInfo | null> {
  return cached("openweather:air", AIR_TTL_MS, MAX_STALE_MS, async () => {
    const res = (await fetchJson(
      `${BASE}/air_pollution?lat=${BUDAPEST.lat}&lon=${BUDAPEST.lon}&appid=${encodeURIComponent(apiKey)}`,
    )) as AirResponse;
    const row = res.list[0];
    if (!row) throw new Error("air_pollution: empty list");
    return {
      index: row.main.aqi,
      label: AQI_LABELS[row.main.aqi] ?? "",
      pm25: round(row.components.pm2_5),
      pm10: round(row.components.pm10),
    };
  });
}
