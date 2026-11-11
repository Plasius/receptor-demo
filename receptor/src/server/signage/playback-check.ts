import "server-only";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/audit/log";
import { sendMail } from "@/server/mail/send";
import { sendPush } from "@/server/push/send";
import { logger } from "@/server/logger";
import { getAlertSettings } from "@/server/signage/anti-theft";
import { resolveDevicePlaylist } from "@/server/signage/queries";

/**
 * Playback check after a screen comes back (user decision 2026-11-11).
 *
 * When a screen reports a power loss / freeze (`power_loss` event, sent on the
 * boot after it), an internet outage (`outage` event) or simply comes back from
 * an offline alert, Receptor asks for at most two screenshots. Each screenshot
 * is the player's filmstrip: 4 frames over 2 s side by side (player-api §4), so
 * one image already shows whether the video moves.
 *
 *   shot 1 moving                     → playing, done
 *   shot 1 still → shot 2 (≈1 min later)
 *   shot 2 moving, or a different picture than shot 1 → playing, done
 *   both black, or both still and the same picture   → frozen: one reboot + mail + push
 *
 * Guards: one automatic reboot per screen per 3 h (shared with the 5 % alert's
 * recovery), never for a stolen or inactive screen, only while it is online, and
 * AUTO_RECOVERY="off" switches the reboot off (the check still runs and mails).
 * A loop with still images and two shots one loop apart could catch the same
 * image twice, so that case only mails ("inconclusive") and never reboots.
 */

const MIN = 60_000;
/** Events and closed alerts younger than this start a check. */
const TRIGGER_WINDOW_MS = 30 * MIN;
/** A second trigger for the same screen within this long belongs to the same incident. */
const DEDUPE_MS = 30 * MIN;
/** The player shows its first video ~90 s after boot; give it time before looking. */
const MIN_UPTIME_SEC = 180;
const ONLINE_WITHIN_MS = 3 * MIN;
/** Screenshot commands expire after 5 minutes on the player side. */
const SHOT_TIMEOUT_MS = 6 * MIN;
/** A check that never gets going (screen dark again) is closed after this long. */
const CHECK_TIMEOUT_MS = 2 * 60 * MIN;
const AUTO_REBOOT_MIN_GAP_MS = 3 * 60 * MIN;

/** Share of pixels that changed by more than PIXEL_DELTA between two frames. */
const PIXEL_DELTA = 12;
/** Above this the picture moves. A frozen screen gives 0 %; the slowest real creative seen (CreativeX, 2026-11-10) 6 %. */
export const MOVING_SHARE = 0.005;
/** Two pictures closer than this are the same picture. */
export const SAME_SHARE = 0.003;
/** Mean brightness (0–255) below this on every frame = black screen. */
export const BLACK_LUMA = 12;

const CELL_W = 48;
const CELL_H = 85;

export type ShotVerdict = "moving" | "still" | "black";
export type Filmstrip = { frames: Buffer[]; verdict: ShotVerdict; motion: number };

export function changedShare(a: Buffer, b: Buffer): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 1;
  let changed = 0;
  for (let i = 0; i < n; i++) if (Math.abs(a[i] - b[i]) > PIXEL_DELTA) changed++;
  return changed / n;
}

const meanLuma = (a: Buffer) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** The filmstrip grid from the JPEG's size: 4 frames, 2 px gaps, frames in the screen's aspect. */
export function filmstripGrid(width: number, height: number, frames = 4, gap = 2): { cols: number; rows: number; fw: number; fh: number } {
  const options = [4, 2, 1].filter((c) => frames % c === 0).map((cols) => {
    const rows = frames / cols;
    const fw = Math.floor((width - (cols - 1) * gap) / cols);
    const fh = Math.floor((height - (rows - 1) * gap) / rows);
    const aspect = fw / fh;
    // Screens are 9:16 or 16:9; the right grid gives one of those.
    const off = Math.min(Math.abs(aspect - 9 / 16), Math.abs(aspect - 16 / 9));
    return { cols, rows, fw, fh, off };
  });
  options.sort((a, b) => a.off - b.off);
  const { cols, rows, fw, fh } = options[0];
  return { cols, rows, fw, fh };
}

/** Width and height of a baseline/progressive JPEG (SOF marker). */
export function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    const len = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

function ffmpegGray(jpeg: Buffer, crop: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-i", "-", "-vf", `crop=${crop},scale=${CELL_W}:${CELL_H},format=gray`, "-f", "rawvideo", "-"]);
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg ${code}: ${err.slice(0, 200)}`))));
    child.stdin.end(jpeg);
  });
}

/** Splits a filmstrip JPEG into small grey frames and says whether it moves, stands or is black. */
export async function analyseFilmstrip(jpeg: Buffer): Promise<Filmstrip> {
  const size = jpegSize(jpeg);
  if (!size) throw new Error("Not a readable JPEG");
  const g = filmstripGrid(size.width, size.height);
  const frames: Buffer[] = [];
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      frames.push(await ffmpegGray(jpeg, `${g.fw}:${g.fh}:${c * (g.fw + 2)}:${r * (g.fh + 2)}`));
    }
  }
  return verdictOf(frames);
}

export function verdictOf(frames: Buffer[]): Filmstrip {
  let motion = 0;
  for (let i = 0; i < frames.length; i++) for (let j = i + 1; j < frames.length; j++) motion = Math.max(motion, changedShare(frames[i], frames[j]));
  const black = frames.every((f) => meanLuma(f) < BLACK_LUMA);
  return { frames, motion, verdict: black ? "black" : motion >= MOVING_SHARE ? "moving" : "still" };
}

export type Judgement = { result: "playing" | "frozen" | "inconclusive"; detail: string };

/**
 * The decision after the second shot. `loopSec` and `hasStills` describe the
 * screen's current loop; `gapSec` is the time between the two shots.
 */
export function judge(s1: Filmstrip, s2: Filmstrip, ctx: { gapSec: number; loopSec: number; hasStills: boolean }): Judgement {
  if (s2.verdict === "moving") return { result: "playing", detail: "a második képen mozog" };
  if (s1.verdict === "black" && s2.verdict === "black") return { result: "frozen", detail: "mindkét képen fekete a kijelző" };
  const same = changedShare(s1.frames[0], s2.frames[0]) < SAME_SHARE;
  if (!same) return { result: "playing", detail: "a két kép más-más tartalmat mutat" };
  const phase = ctx.loopSec > 0 ? ctx.gapSec % ctx.loopSec : ctx.gapSec;
  const aligned = ctx.loopSec > 0 && Math.min(phase, ctx.loopSec - phase) < 4;
  if (ctx.hasStills && aligned) {
    return { result: "inconclusive", detail: "két azonos állókép, de a loopban állókép is van, és a két felvétel egy loopnyira esett" };
  }
  return { result: "frozen", detail: "két képernyőképen sem mozog a kép, és a kettő ugyanaz" };
}

const reasonText: Record<string, string> = {
  power_loss: "áramszünet / lefagyás után",
  outage: "internetkimaradás után",
  back_online: "kiesés után",
};

/** Starts a check for every screen that has just come back. */
async function startChecks(now: Date): Promise<void> {
  const since = new Date(now.getTime() - TRIGGER_WINDOW_MS);
  const events = await prisma.deviceEvent.findMany({
    where: { type: { in: ["power_loss", "outage"] }, receivedAt: { gte: since } },
    select: { deviceId: true, type: true },
  });
  const closed = await prisma.deviceAlert.findMany({
    where: { kind: "offline", resolution: "back_online", closedAt: { gte: since } },
    select: { deviceId: true },
  });
  const triggers = new Map<string, string>();
  for (const e of events) triggers.set(e.deviceId, e.type === "power_loss" ? "power_loss" : triggers.get(e.deviceId) ?? "outage");
  for (const a of closed) if (!triggers.has(a.deviceId)) triggers.set(a.deviceId, "back_online");

  for (const [deviceId, reason] of triggers) {
    const recent = await prisma.devicePlaybackCheck.findFirst({
      where: { deviceId, createdAt: { gte: new Date(now.getTime() - DEDUPE_MS) } },
    });
    if (recent) continue;
    const d = await prisma.device.findUnique({ where: { id: deviceId }, select: { active: true, theftReportedAt: true, playerSecretHash: true } });
    if (!d || !d.active || d.theftReportedAt || !d.playerSecretHash) continue;
    await prisma.devicePlaybackCheck.create({ data: { deviceId, reason, createdAt: now } });
  }
}

async function requestShot(deviceId: string, now: Date): Promise<string> {
  const id = randomUUID();
  await prisma.device.update({ where: { id: deviceId }, data: { screenshotRequestId: id, screenshotRequestedAt: now } });
  return id;
}

/** The uploaded screenshot for this request, if it has arrived. */
async function arrivedShot(deviceId: string, requestId: string | null): Promise<{ bytes: Buffer; capturedAt: Date } | null> {
  if (!requestId) return null;
  const s = await prisma.deviceScreenshot.findUnique({ where: { deviceId } });
  if (!s || s.requestId !== requestId) return null;
  return { bytes: Buffer.from(s.bytes), capturedAt: s.capturedAt };
}

async function finish(id: string, now: Date, result: string, detail: string): Promise<void> {
  await prisma.devicePlaybackCheck.update({ where: { id }, data: { result, detail, finishedAt: now } });
}

async function loopInfo(deviceId: string, now: Date): Promise<{ loopSec: number; hasStills: boolean }> {
  const d = await prisma.device.findUnique({ where: { id: deviceId }, include: { location: { include: { network: true } } } });
  if (!d?.location) return { loopSec: 0, hasStills: true };
  const n = d.location.network;
  const { slots } = await resolveDevicePlaylist(
    { locationId: d.locationId },
    { slotCount: n.slotCount, slotDurationSec: n.slotDurationSec, programmaticSlotIndex: n.programmaticSlotIndex },
    now,
  );
  const loopSec = slots.reduce((s, x) => s + x.durationSec, 0);
  const hasStills = slots.some((s) => s.media?.mediaType !== "video" || s.mediaRotation.some((m) => m.mediaType !== "video"));
  return { loopSec, hasStills };
}

async function lastAutoReboot(deviceId: string): Promise<Date | null> {
  const [a, c] = await Promise.all([
    prisma.deviceAlert.findFirst({ where: { deviceId, autoRebootAt: { not: null } }, orderBy: { autoRebootAt: "desc" }, select: { autoRebootAt: true } }),
    prisma.devicePlaybackCheck.findFirst({ where: { deviceId, rebootAt: { not: null } }, orderBy: { rebootAt: "desc" }, select: { rebootAt: true } }),
  ]);
  const times = [a?.autoRebootAt, c?.rebootAt].filter((t): t is Date => !!t).map((t) => t.getTime());
  return times.length ? new Date(Math.max(...times)) : null;
}

/** Moves every open check one step on. Runs every minute. */
export async function runPlaybackChecks(now = new Date()): Promise<void> {
  await startChecks(now);
  const open = await prisma.devicePlaybackCheck.findMany({
    where: { finishedAt: null },
    include: { device: { include: { location: true } } },
    orderBy: { createdAt: "asc" },
  });
  for (const c of open) {
    try {
      await step(c, now);
    } catch (e) {
      logger.error({ err: e, check: c.id }, "lejátszás-ellenőrzés hiba");
      await finish(c.id, now, "skipped", `hiba: ${String(e).slice(0, 200)}`);
    }
  }
}

type OpenCheck = Awaited<ReturnType<typeof prisma.devicePlaybackCheck.findMany>>[number] & {
  device: { id: string; assetId: string | null; active: boolean; theftReportedAt: Date | null; lastSeenAt: Date | null; lastUptimeSec: number | null; location: { name: string } | null };
};

async function step(c: OpenCheck, now: Date): Promise<void> {
  const d = c.device;
  if (!d.active || d.theftReportedAt) return finish(c.id, now, "skipped", "inaktív vagy ellopottként jelölt képernyő");
  if (now.getTime() - c.createdAt.getTime() > CHECK_TIMEOUT_MS && !c.shot1RequestId) {
    return finish(c.id, now, "skipped", "a képernyő nem lett újra elérhető az ellenőrzéshez");
  }
  const online = !!d.lastSeenAt && now.getTime() - d.lastSeenAt.getTime() <= ONLINE_WITHIN_MS;

  // Shot 1: once the screen is online and has been up long enough to play.
  if (!c.shot1RequestId) {
    if (!online || (d.lastUptimeSec ?? 0) < MIN_UPTIME_SEC) return;
    const id = await requestShot(d.id, now);
    await prisma.devicePlaybackCheck.update({ where: { id: c.id }, data: { shot1RequestId: id, shot1RequestedAt: now } });
    return;
  }

  if (!c.shot1At) {
    const shot = await arrivedShot(d.id, c.shot1RequestId);
    if (!shot) {
      if (now.getTime() - c.shot1RequestedAt!.getTime() > SHOT_TIMEOUT_MS) await finish(c.id, now, "no_screenshot", "az első képernyőkép nem érkezett meg");
      return;
    }
    const a = await analyseFilmstrip(shot.bytes);
    await prisma.devicePlaybackCheck.update({
      where: { id: c.id },
      data: { shot1At: shot.capturedAt, shot1Verdict: a.verdict, shot1Bytes: new Uint8Array(shot.bytes) },
    });
    if (a.verdict === "moving") return finish(c.id, now, "playing", "az első képen mozog");
    const id = await requestShot(d.id, now);
    await prisma.devicePlaybackCheck.update({ where: { id: c.id }, data: { shot2RequestId: id, shot2RequestedAt: now } });
    return;
  }

  const shot2 = await arrivedShot(d.id, c.shot2RequestId);
  if (!shot2) {
    if (c.shot2RequestedAt && now.getTime() - c.shot2RequestedAt.getTime() > SHOT_TIMEOUT_MS) {
      await finish(c.id, now, "no_screenshot", "a második képernyőkép nem érkezett meg");
    }
    return;
  }
  const s1 = await analyseFilmstrip(Buffer.from(c.shot1Bytes!));
  const s2 = await analyseFilmstrip(shot2.bytes);
  const gapSec = (shot2.capturedAt.getTime() - c.shot1At.getTime()) / 1000;
  const verdict = judge(s1, s2, { gapSec, ...(await loopInfo(d.id, now)) });
  await prisma.devicePlaybackCheck.update({ where: { id: c.id }, data: { shot2At: shot2.capturedAt, shot2Verdict: s2.verdict } });

  const label = `${d.assetId ?? d.id} · ${d.location?.name ?? "?"}`;
  const why = reasonText[c.reason] ?? "visszatérés után";
  const attachments = [
    { filename: `${d.assetId}-1.jpg`, content: Buffer.from(c.shot1Bytes!) },
    { filename: `${d.assetId}-2.jpg`, content: shot2.bytes },
  ];
  const { recipients } = await getAlertSettings();

  if (verdict.result === "playing") return finish(c.id, now, "playing", verdict.detail);

  if (verdict.result === "inconclusive") {
    await finish(c.id, now, "inconclusive", verdict.detail);
    const text = `Ellenőrzés ${why}: ${verdict.detail}. Nem indítottam újra; érdemes ránézni.`;
    await sendMail({ to: recipients, subject: `Nézz rá: ${label}`, text: `${label}: ${text}`, attachments }, { type: "DevicePlaybackCheck", id: c.id });
    await sendPush({ title: `Nézz rá: ${label}`, body: text, url: "/telefon", tag: `check-${d.id}` });
    return;
  }

  // Frozen.
  const last = await lastAutoReboot(d.id);
  const tooSoon = !!last && now.getTime() - last.getTime() < AUTO_REBOOT_MIN_GAP_MS;
  const off = process.env.AUTO_RECOVERY === "off";
  if (!online || tooSoon || off) {
    const reason = off ? "az automatikus újraindítás ki van kapcsolva" : tooSoon ? "3 órán belül már volt automatikus újraindítás" : "a képernyő közben elérhetetlen lett";
    await finish(c.id, now, "inconclusive", `${verdict.detail}; nem indítottam újra: ${reason}`);
    const text = `Ellenőrzés ${why}: ${verdict.detail}. Nem indítottam újra (${reason}).`;
    await sendMail({ to: recipients, subject: `Nem játszik: ${label}`, text: `${label}: ${text}`, attachments }, { type: "DevicePlaybackCheck", id: c.id });
    await sendPush({ title: `Nem játszik: ${label}`, body: text, url: "/telefon", tag: `check-${d.id}` });
    return;
  }

  await prisma.device.update({ where: { id: d.id }, data: { rebootRequestId: randomUUID(), rebootRequestedAt: now } });
  await prisma.devicePlaybackCheck.update({ where: { id: c.id }, data: { result: "rebooted", detail: verdict.detail, rebootAt: now, finishedAt: now } });
  await writeAuditLog({
    userId: null,
    action: "update",
    entityType: "Device",
    entityId: d.id,
    changes: { tavoliUjrainditas: { old: null, new: `automatikus (lejátszás-ellenőrzés ${why})` } },
  });
  const text = `Ellenőrzés ${why}: ${verdict.detail}. Automatikusan újraindítottam. Ehhez az esethez több automatikus újraindítás nem lesz.`;
  await sendMail({ to: recipients, subject: `Automatikus újraindítás: ${label}`, text: `${label}: ${text}`, attachments }, { type: "DevicePlaybackCheck", id: c.id });
  await sendPush({ title: `Automatikus újraindítás: ${label}`, body: text, url: "/telefon", tag: `check-${d.id}` });
}

/** Checks older than 90 days go, like the tamper log. */
export async function purgePlaybackChecks(now = new Date()): Promise<void> {
  await prisma.devicePlaybackCheck.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * 24 * 60 * MIN) } } });
}
