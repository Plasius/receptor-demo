import type { InfoConfig } from "@/server/info/config";
import type { InfoFeed } from "@/server/info/feed";

/**
 * The info-screen template, drawn in the browser for the operator preview —
 * and the visual reference the Android player reproduces natively. Portrait
 * 9:16; every size is in container-width units (cqw) so it scales to any box.
 *
 * Layout rule (Hungarian advertising law): public-interest data on top, the
 * commercial QR band separated at the bottom and explicitly labelled
 * "Hirdetés".
 */
const AQI_COLORS = ["#64748b", "#16a34a", "#65a30d", "#ca8a04", "#ea580c", "#dc2626"];

const TRANSIT_COLORS: Record<string, string> = {
  BUS: "#009FE3",
  TROLLEYBUS: "#E41F18",
  TRAM: "#FFD800",
  SUBWAY: "#333333",
  RAIL: "#4AA02C",
  FERRY: "#0B5FA5",
};

const timeHu = (iso: string) =>
  new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", hour: "2-digit", minute: "2-digit" }).format(
    new Date(iso),
  );

export function InfoScreen({
  config,
  feed,
  now,
  qrSvg,
}: {
  config: InfoConfig;
  feed: InfoFeed;
  now: Date;
  /** Pre-rendered QR (SVG markup) for config.qr.url. */
  qrSvg: string | null;
}) {
  const show = new Set(config.panels);
  const { day, weather, airQuality, transitAlerts } = feed;

  return (
    <div
      className="flex aspect-[9/16] w-full flex-col overflow-hidden bg-[#0b1220] text-white [container-type:inline-size]"
      style={{ fontFamily: "system-ui, sans-serif" }}
    >
      <div className="flex flex-1 flex-col gap-[4cqw] p-[6cqw]">
        <div>
          <p className="text-[4cqw] font-medium uppercase tracking-[0.3em] text-sky-300">{config.title}</p>
          <p className="mt-[1cqw] text-[13cqw] font-semibold leading-none">{timeHu(now.toISOString())}</p>
          {show.has("day") && (
            <>
              <p className="mt-[2cqw] text-[5.5cqw] font-medium">
                {day.label}, {day.weekday}
              </p>
              {day.nameDays.length > 0 && (
                <p className="text-[4.5cqw] text-white/70">
                  Névnap: <span className="text-white">{day.nameDays.slice(0, 3).join(", ")}</span>
                </p>
              )}
            </>
          )}
        </div>

        {show.has("weather") && weather && (
          <div className="flex items-center justify-between rounded-[3cqw] bg-white/5 p-[4cqw]">
            <div>
              <p className="text-[16cqw] font-semibold leading-none">{weather.tempC}°</p>
              <p className="mt-[1cqw] text-[4.5cqw] text-white/80 first-letter:uppercase">{weather.description}</p>
            </div>
            <div className="text-right text-[4cqw] text-white/70">
              <p>
                ↑ {weather.maxC}° · ↓ {weather.minC}°
              </p>
              <p>Hőérzet {weather.feelsLikeC}°</p>
              <p>
                Napkelte {timeHu(weather.sunrise)} · Napnyugta {timeHu(weather.sunset)}
              </p>
            </div>
          </div>
        )}

        {show.has("airQuality") && airQuality && (
          <div className="flex items-center gap-[3cqw] rounded-[3cqw] bg-white/5 p-[4cqw]">
            <span
              className="rounded-full px-[3cqw] py-[1cqw] text-[4.5cqw] font-semibold"
              style={{ backgroundColor: AQI_COLORS[airQuality.index] ?? AQI_COLORS[0] }}
            >
              Levegő: {airQuality.label}
            </span>
            <span className="text-[4cqw] text-white/70">
              PM2.5 {airQuality.pm25} · PM10 {airQuality.pm10} µg/m³
            </span>
          </div>
        )}

        {show.has("transitAlerts") && transitAlerts && transitAlerts.alerts.length > 0 && (
          <div className="space-y-[2cqw] rounded-[3cqw] border-[0.4cqw] border-amber-400/60 bg-amber-400/10 p-[4cqw]">
            <p className="text-[4cqw] font-semibold uppercase tracking-[0.2em] text-amber-300">⚠ Forgalmi változás</p>
            {transitAlerts.alerts.map((a) => (
              <div key={a.id} className="space-y-[1cqw]">
                <div className="flex flex-wrap items-center gap-[1.5cqw]">
                  {a.routes.map((r) => (
                    <span
                      key={r.name}
                      className="min-w-[10cqw] rounded-[1.5cqw] px-[1.5cqw] py-[0.3cqw] text-center text-[4cqw] font-bold"
                      style={{
                        backgroundColor: r.color ?? TRANSIT_COLORS[r.type] ?? "#009FE3",
                        color: r.textColor ?? (r.type === "TRAM" ? "#000" : "#fff"),
                      }}
                    >
                      {r.name}
                    </span>
                  ))}
                </div>
                <p className="text-[3.5cqw] uppercase tracking-wide text-amber-200/80">{a.title}</p>
                {a.description && <p className="text-[4.2cqw] leading-snug">{a.description}</p>}
              </div>
            ))}
          </div>
        )}

        <p className="mt-auto text-[3cqw] text-white/40">
          Közérdekű információ{feed.attributions.length > 0 ? ` · ${feed.attributions.join(" · ")}` : ""}
        </p>
      </div>

      {show.has("qr") && config.qr && (
        <div className="flex items-center gap-[4cqw] border-t-[0.5cqw] border-dashed border-white/30 bg-white p-[5cqw] text-[#0b1220]">
          <div className="w-[24cqw] shrink-0" dangerouslySetInnerHTML={{ __html: qrSvg ?? "" }} />
          <div>
            <p className="text-[3cqw] font-semibold uppercase tracking-[0.25em] text-[#0b1220]/60">Hirdetés</p>
            <p className="text-[5.5cqw] font-semibold leading-tight">{config.qr.label}</p>
          </div>
        </div>
      )}
    </div>
  );
}
