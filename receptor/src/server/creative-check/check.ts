import "server-only";
import { prisma } from "@/server/db/client";
import type { VideoProbeResult } from "./ffprobe";

export type CreativeCheckResult = {
  passed: boolean;
  probe: { widthPx: number; heightPx: number; durationSec: number; formats: string[]; codecName: string | null; fps: number | null };
  issues: string[];
  deviceCount: number;
};

/** REQ-M4-06: kodek- és képkocka-korlátok — ezek a hálózattól/eszköztípustól függetlenül, globálisan érvényesek (a felbontás/formátum/hossz viszont, ahogy eddig is, eszköztípusonként konfigurált). */
const REQUIRED_CODEC = "h264";
const MIN_FPS = 24;
const MAX_FPS = 60;

/**
 * A kinyert videó-jellemzőket veti össze a célhálózat AKTÍV eszközeivel.
 * Szigorú (hard block) szabály: a felbontásnak PONTOSAN egyeznie kell
 * MINDEN aktív eszköz felbontásával, a formátumnak szerepelnie kell MINDEN
 * érintett eszköztípus engedélyezett formátum-listáján, és a hossznak a
 * LEGSZIGORÚBB (legkisebb) eszköztípus-limiten belül kell maradnia.
 */
export async function checkVideoAgainstNetwork(
  networkId: string,
  probe: VideoProbeResult,
): Promise<CreativeCheckResult> {
  const devices = await prisma.device.findMany({
    where: { active: true, location: { networkId } },
    include: { deviceType: true },
  });

  const issues: string[] = [];

  if (devices.length === 0) {
    issues.push("Ehhez a hálózathoz nincs rögzítve aktív eszköz — az ellenőrzés nem végezhető el.");
    return { passed: false, probe: { ...probe }, issues, deviceCount: 0 };
  }

  const mismatchedResolution = devices.filter(
    (d) => d.resolutionWidth !== probe.widthPx || d.resolutionHeight !== probe.heightPx,
  );
  if (mismatchedResolution.length > 0) {
    const examples = [...new Set(mismatchedResolution.map((d) => `${d.assetId} (${d.resolutionWidth}×${d.resolutionHeight})`))].slice(0, 5);
    issues.push(
      `Felbontás-eltérés: a videó ${probe.widthPx}×${probe.heightPx}, de ${mismatchedResolution.length} eszköz mást vár — pl. ${examples.join(", ")}.`,
    );
  }

  const deviceTypes = [...new Map(devices.map((d) => [d.deviceTypeId, d.deviceType])).values()];

  for (const type of deviceTypes) {
    const allowed = type.allowedFormats.split(",").map((f) => f.trim().toLowerCase()).filter(Boolean);
    const matches = allowed.some((a) => probe.formats.includes(a));
    if (!matches) {
      issues.push(
        `Formátum-eltérés: a(z) "${type.name}" eszköztípus csak (${allowed.join(", ")}) formátumot fogad el, a feltöltött fájl felismert formátumai: ${probe.formats.join(", ")}.`,
      );
    }
  }

  const durationLimits = deviceTypes.map((t) => t.maxDurationSec).filter((v): v is number => v !== null);
  if (durationLimits.length > 0) {
    const strictestLimit = Math.min(...durationLimits);
    if (probe.durationSec > strictestLimit) {
      issues.push(
        `Túl hosszú: a videó ${probe.durationSec} másodperc, a legszigorúbb eszköztípus-limit ${strictestLimit} másodperc.`,
      );
    }
  }

  if (probe.codecName !== REQUIRED_CODEC) {
    issues.push(
      `Kodek-eltérés: csak ${REQUIRED_CODEC.toUpperCase()} kodek fogadható el, a feltöltött fájl kodekje: ${probe.codecName ?? "ismeretlen"}.`,
    );
  }

  if (probe.fps === null) {
    issues.push("A képkockasebesség nem állapítható meg a fájlból.");
  } else if (probe.fps < MIN_FPS || probe.fps > MAX_FPS) {
    issues.push(
      `Képkockasebesség-eltérés: ${MIN_FPS}–${MAX_FPS} fps fogadható el, a feltöltött fájl ${probe.fps.toFixed(2)} fps.`,
    );
  }

  return {
    passed: issues.length === 0,
    probe: { ...probe },
    issues,
    deviceCount: devices.length,
  };
}
