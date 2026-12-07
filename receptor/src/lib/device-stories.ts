import { isNightlyRestartEvent } from "@/lib/nightly-restart";

/**
 * Eszköznapló in plain words (user, 2026-11-05: "so that I could have understood the outage
 * stories the first time"). The player logs raw events — power_loss, shutdown_clean, boot,
 * outage, usb_attached, pin_* — and this turns them into one line per story: a stop and the
 * boot after it become one row with how long the screen was out, and an `outage` report says
 * where the break was (meanings from the player session, 2026-11-05).
 */

export type RawDeviceEvent = { id: string; assetId: string; type: string; at: string; detail: string | null };

export type DeviceStory = {
  id: string;
  assetId: string;
  /** When it began (for an outage: the last answered heartbeat). */
  from: string;
  /** When it ended, if known. */
  to: string | null;
  minutes: number | null;
  tone: "bad" | "warn" | "info";
  title: string;
  text: string;
  /** The player's raw line(s), for the curious. */
  raw: string;
  nightly: boolean;
};

const MINUTE = 60_000;
/** A stop and a boot further apart than this are not one story. */
const PAIR_WINDOW = 12 * 60 * MINUTE;

/** "min=6 samples=1 wifiOff=0 …" → { min: "6", … } */
export function parseDetail(detail: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (detail ?? "").split(/\s+/)) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function signal(rssi: string | undefined): string | null {
  const v = rssi ? Number(rssi.split("..")[0]) : NaN;
  if (!Number.isFinite(v)) return null;
  return v >= -60 ? `jó jel (${v} dBm)` : v >= -70 ? `közepes jel (${v} dBm)` : `gyenge jel (${v} dBm)`;
}

/** Where an `outage` report puts the break, in one sentence. */
export function outageText(detail: string | null): string {
  const d = parseDetail(detail);
  const wifiOff = Number(d.wifiOff ?? 0), noNet = Number(d.noNet ?? 0);
  const temp = Number(d.tempMax ?? 0);
  let where: string;
  if (wifiOff > 0) where = "A képernyőn ki volt kapcsolva a Wi-Fi.";
  else if (noNet > 0) where = "A képernyő elvesztette a Wi-Fi kapcsolatot (a router nem volt elérhető, gyenge jel, vagy a router újraindult).";
  else {
    const s = signal(d.rssi);
    where = `A képernyő végig a Wi-Fi-n maradt${s ? `, ${s}` : ""}: a hiba a router mögött volt (a helyszín internete), vagy a szerver nem válaszolt.`;
  }
  return `${where} A lejátszás közben is ment.${temp >= 70 ? ` A lejátszó meleg volt: ${temp} °C.` : ""}`;
}

function mins(a: string, b: string): number {
  return Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / MINUTE));
}

/** Newest first, like the raw log. */
export function buildDeviceStories(events: RawDeviceEvent[]): DeviceStory[] {
  const byDevice = new Map<string, RawDeviceEvent[]>();
  for (const e of events) byDevice.set(e.assetId, [...(byDevice.get(e.assetId) ?? []), e]);
  const stories: DeviceStory[] = [];

  for (const list of byDevice.values()) {
    const asc = [...list].sort((a, b) => a.at.localeCompare(b.at));
    for (let i = 0; i < asc.length; i++) {
      const e = asc[i];
      const next = asc[i + 1];
      const rawOf = (...xs: RawDeviceEvent[]) => xs.map((x) => `${x.type}${x.detail ? ` ${x.detail}` : ""}`).join(" → ");
      const boots = (x: RawDeviceEvent) => next && next.type === "boot" && new Date(next.at).getTime() - new Date(x.at).getTime() <= PAIR_WINDOW;

      if ((e.type === "power_loss" || e.type === "shutdown_clean") && boots(e)) {
        const m = mins(e.at, next!.at);
        const nightly = e.type === "shutdown_clean" && isNightlyRestartEvent(e.type, e.at);
        stories.push(
          e.type === "power_loss"
            ? { id: e.id, assetId: e.assetId, from: e.at, to: next!.at, minutes: m, tone: "bad", nightly: false, raw: rawOf(e, next!),
                title: "Áramszünet (vagy lefagyás)",
                text: `Nem szabályosan állt le, kb. ${m} percig nem működött és nem játszott. Leggyakrabban kihúzták vagy elment az áram a helyszínen. A kezdő időpont az utolsó életjel.` }
            : { id: e.id, assetId: e.assetId, from: e.at, to: next!.at, minutes: m, tone: "info", nightly, raw: rawOf(e, next!),
                title: nightly ? "Éjszakai újraindítás" : "Újraindítás",
                text: nightly ? "Ütemezett, minden éjjel." : `A lejátszó szabályosan újraindult (távoli kérés, önjavítás vagy frissítés), kb. ${m} perc alatt.` },
        );
        i++; // the boot belongs to this story
        continue;
      }
      if (e.type === "outage") {
        const m = Number(parseDetail(e.detail).min);
        const from = Number.isFinite(m) ? new Date(new Date(e.at).getTime() - m * MINUTE).toISOString() : e.at;
        stories.push({ id: e.id, assetId: e.assetId, from, to: e.at, minutes: Number.isFinite(m) ? m : null, tone: "warn", nightly: false, raw: rawOf(e),
          title: "Internetkimaradás", text: outageText(e.detail) });
        continue;
      }
      const simple: Record<string, [DeviceStory["tone"], string, string]> = {
        power_loss: ["bad", "Áramszünet (vagy lefagyás)", "Nem szabályosan állt le; a bekapcsolás még nem érkezett meg."],
        shutdown_clean: ["info", "Szabályos leállítás", "A bekapcsolás még nem érkezett meg."],
        boot: ["info", "Bekapcsolás", ""],
        usb_attached: ["warn", "USB eszköz csatlakoztatva", e.detail ? `Eszköz: ${e.detail}. Karbantartás, vagy valaki hozzányúlt a lejátszóhoz.` : "Karbantartás, vagy valaki hozzányúlt a lejátszóhoz."],
        adb_connected: ["bad", "Hibakereső (adb) kapcsolat", `${e.detail ? `${e.detail}. ` : ""}A lejátszót számítógépről vagy telefonról vezérelték. Karbantartás, vagy illetéktelen hozzáférés.`],
        adb_disconnected: ["info", "Hibakereső (adb) kapcsolat vége", e.detail ?? ""],
        adb_enabled: ["warn", "USB-hibakeresés bekapcsolva", e.detail ?? ""],
        adb_disabled: ["info", "USB-hibakeresés kikapcsolva", e.detail ?? ""],
        pin_ok: ["info", "Karbantartó PIN beírva", "Helyes PIN: valaki a helyszínen belépett a lejátszó beállításaiba."],
        pin_failed: ["bad", "Hibás karbantartó PIN", "Valaki rossz PIN-nel próbált belépni a lejátszó beállításaiba."],
      };
      const [tone, title, text] = simple[e.type] ?? ["info", e.type, e.detail ?? ""];
      stories.push({ id: e.id, assetId: e.assetId, from: e.at, to: null, minutes: null, tone, title, text, raw: rawOf(e),
        nightly: isNightlyRestartEvent(e.type, e.at) });
    }
  }
  return stories.sort((a, b) => b.from.localeCompare(a.from));
}
