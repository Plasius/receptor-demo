import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/audit/log";
import { sendMail } from "@/server/mail/send";
import { sendPush } from "@/server/push/send";
import { getAlertSettings, inQuietHours } from "@/server/signage/anti-theft";
import { LOG_REQUEST_TTL_MS } from "@/server/signage/player-log";
import { PERSISTENT_PLAYBACK_ERROR_MS } from "@/lib/playback-error";

/**
 * Failing-screen alert (user decision 2026-10-31): an hour with at least 5 % of
 * plays failed opens one incident per screen, until a later hour is back under
 * it. In the week before the decision 5 % and 10 % flagged the same hours, and
 * the guarantee is 97 %. Play logs arrive hourly, so this is never faster than that.
 */
export const PLAYBACK_ALERT_RATIO = 0.05;
/** Fewer plays than this (a unit just booted, or a nearly empty loop) say too little. */
const MIN_PLAYS_PER_HOUR = 60;
/** A backlog from a screen that was offline is not news: only recent hours count. */
const RECENT_HOURS = 3;

const timeFmt = new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", dateStyle: "short", timeStyle: "short" });
const url = () => `${process.env.APP_URL ?? "https://receptor.example.com"}/lejatszok`;

type Hour = { hourStart: Date; plays: number; errors: number };

const HOUR_MS = 3_600_000;
/** One automatic reboot per screen in this long, whatever the alerts. */
const AUTO_REBOOT_MIN_GAP_MS = 3 * HOUR_MS;
const ONLINE_WITHIN_MS = 3 * 60_000;

export type RecoveryState = {
  /** The hour the alert is about. */
  failingHour: Date | null;
  lastSeenAt: Date | null;
  lastUptimeSec: number | null;
  lastPlaybackError: string | null;
  active: boolean;
  theftReportedAt: Date | null;
  rebootRequestId: string | null;
  lastAutoRebootAt: Date | null;
};

/**
 * Whether a screen on an open alert should be recovered now. Only for a current
 * problem: the failing hour is the last complete one, the screen has not started
 * since that hour ended, and the error still shows. So an alert about an hour
 * already dealt with never reboots a healthy screen.
 */
export function shouldAutoRecover(s: RecoveryState, now: Date): boolean {
  if (!s.failingHour || !s.active || s.theftReportedAt || s.rebootRequestId || !s.lastPlaybackError) return false;
  const thisHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  if (s.failingHour.getTime() !== thisHour - HOUR_MS) return false;
  if (!s.lastSeenAt || now.getTime() - s.lastSeenAt.getTime() > ONLINE_WITHIN_MS) return false;
  if (s.lastUptimeSec === null || s.lastUptimeSec < (now.getTime() - thisHour) / 1000) return false;
  if (s.lastAutoRebootAt && now.getTime() - s.lastAutoRebootAt.getTime() < AUTO_REBOOT_MIN_GAP_MS) return false;
  return true;
}

/**
 * Automatic recovery (user decision 2026-11-01): save the screen's log, then one
 * reboot. Never a second reboot for the same alert. Waits for the log only as
 * long as the request lives, so a missing log never leaves a screen frozen.
 * AUTO_RECOVERY="off" in .env switches it off.
 */
async function autoRecover(now: Date, recipients: string[]): Promise<void> {
  if (process.env.AUTO_RECOVERY === "off") return;
  const alerts = await prisma.deviceAlert.findMany({
    where: { kind: "playback_errors", closedAt: null, autoRebootAt: null },
    include: { device: { include: { location: true } } },
  });
  for (const a of alerts) {
    const d = a.device;
    const previous = await prisma.deviceAlert.findFirst({
      where: { deviceId: d.id, autoRebootAt: { not: null } },
      orderBy: { autoRebootAt: "desc" },
    });
    const state = { ...d, failingHour: a.silentSince, lastAutoRebootAt: previous?.autoRebootAt ?? null };
    if (!shouldAutoRecover(state, now)) continue;

    if (!a.autoLogRequestedAt) {
      await prisma.deviceAlert.update({ where: { id: a.id }, data: { autoLogRequestedAt: now } });
      await prisma.device.update({ where: { id: d.id }, data: { logRequestId: randomUUID(), logRequestedAt: now } });
      continue;
    }
    const logArrived = d.lastLogAt !== null && d.lastLogAt >= a.autoLogRequestedAt;
    if (!logArrived && now.getTime() - a.autoLogRequestedAt.getTime() < LOG_REQUEST_TTL_MS) continue;

    await prisma.deviceAlert.update({ where: { id: a.id }, data: { autoRebootAt: now } });
    await prisma.device.update({ where: { id: d.id }, data: { rebootRequestId: randomUUID(), rebootRequestedAt: now } });
    await writeAuditLog({
      userId: null,
      action: "update",
      entityType: "Device",
      entityId: d.id,
      changes: { tavoliUjrainditas: { old: null, new: "automatikus (hibás lejátszás)" } },
    });
    const label = `${d.assetId} · ${d.location.name}`;
    const text = `Automatikus újraindítás a hibás lejátszás miatt. Napló: ${logArrived ? "elmentve" : "nem érkezett meg"}. Ehhez a riasztáshoz több automatikus újraindítás nem lesz.`;
    await sendMail({ to: recipients, subject: `Automatikus újraindítás: ${label}`, text: `${label}: ${text}\n${url()}` }, { type: "DeviceAlert", id: a.id });
    await sendPush({ title: `Automatikus újraindítás: ${label}`, body: text, url: "/telefon", tag: `playback-${d.id}` });
  }
}

export function isFailingHour(h: Pick<Hour, "plays" | "errors">): boolean {
  return h.plays >= MIN_PLAYS_PER_HOUR && h.errors / h.plays >= PLAYBACK_ALERT_RATIO;
}

const percent = (h: Pick<Hour, "plays" | "errors">) => Math.round((100 * h.errors) / Math.max(h.plays, 1));

export async function checkPlaybackErrors(now = new Date()): Promise<void> {
  const rows = await prisma.playLog.groupBy({
    by: ["deviceId", "hourStart"],
    where: { hourStart: { gte: new Date(now.getTime() - RECENT_HOURS * 3_600_000) } },
    _sum: { playCount: true, errorCount: true },
  });
  const latest = new Map<string, Hour>();
  for (const r of rows) {
    const known = latest.get(r.deviceId);
    if (known && known.hourStart >= r.hourStart) continue;
    latest.set(r.deviceId, { hourStart: r.hourStart, plays: r._sum.playCount ?? 0, errors: r._sum.errorCount ?? 0 });
  }

  const openAlerts = await prisma.deviceAlert.findMany({
    where: { kind: "playback_errors", closedAt: null },
    include: { device: { include: { location: true } } },
  });
  const openByDevice = new Map(openAlerts.map((a) => [a.deviceId, a]));
  const settings = await getAlertSettings();

  for (const [deviceId, hour] of latest) {
    const open = openByDevice.get(deviceId);
    if (isFailingHour(hour) && !open) {
      await prisma.deviceAlert.create({ data: { deviceId, kind: "playback_errors", openedAt: now, silentSince: hour.hourStart } });
    } else if (!isFailingHour(hour) && open && open.silentSince && hour.hourStart > open.silentSince) {
      await prisma.deviceAlert.update({ where: { id: open.id }, data: { closedAt: now, resolution: "recovered" } });
      if (open.mailedAt) {
        const label = `${open.device.assetId} · ${open.device.location.name}`;
        const text = `A hibás lejátszások aránya újra rendben (${percent(hour)} %, ${timeFmt.format(hour.hourStart)}).`;
        await sendMail({ to: settings.recipients, subject: `Rendben: ${label}`, text: `${label}: ${text}\n${url()}` }, { type: "DeviceAlert", id: open.id });
        await sendPush({ title: `Rendben: ${label}`, body: text, url: "/telefon", tag: `playback-${deviceId}` });
      }
    }
  }

  await autoRecover(now, settings.recipients);
  await checkPersistentPlaybackErrors(now, settings.recipients);

  if (inQuietHours(now, settings.quietFrom, settings.quietTo)) return;
  const pending = await prisma.deviceAlert.findMany({
    where: { kind: "playback_errors", closedAt: null, mailedAt: null },
    include: { device: { include: { location: true } } },
  });
  for (const a of pending) {
    const hour = rows.find((r) => r.deviceId === a.deviceId && r.hourStart.getTime() === a.silentSince?.getTime());
    const h = { plays: hour?._sum.playCount ?? 0, errors: hour?._sum.errorCount ?? 0 };
    const label = `${a.device.assetId} · ${a.device.location.name}`;
    const text = `${h.errors} / ${h.plays} lejátszás hibás (${percent(h)} %) ebben az órában: ${a.silentSince ? timeFmt.format(a.silentSince) : "?"}.`;
    const sent = await sendMail(
      { to: settings.recipients, subject: `Hibás lejátszás: ${label}`, text: `${label}: ${text}\nHa rendbe jön, külön e-mailt kapsz.\n${url()}` },
      { type: "DeviceAlert", id: a.id },
    );
    const pushed = await sendPush({ title: `Hibás lejátszás: ${label}`, body: text, url: "/telefon", tag: `playback-${a.deviceId}` });
    if (sent || pushed > 0) await prisma.deviceAlert.update({ where: { id: a.id }, data: { mailedAt: now } });
  }
}

/**
 * A screen that keeps reporting a playback error for 2 hours while online (user, 2026-11-14):
 * one mail + push, and a „Rendben” one when the player clears it. A single short stall never
 * gets here, because the player clears its error after a clean hour.
 */
export async function checkPersistentPlaybackErrors(now: Date, recipients: string[]): Promise<void> {
  const since = new Date(now.getTime() - PERSISTENT_PLAYBACK_ERROR_MS);
  const failing = await prisma.device.findMany({
    where: {
      active: true,
      theftReportedAt: null,
      lastPlaybackError: { not: null },
      playbackErrorSince: { lte: since },
      lastSeenAt: { gte: new Date(now.getTime() - ONLINE_WITHIN_MS) },
    },
    include: { location: true },
  });
  const open = await prisma.deviceAlert.findMany({
    where: { kind: "playback_error_persistent", closedAt: null },
    include: { device: { include: { location: true } } },
  });
  const openIds = new Set(open.map((a) => a.deviceId));

  for (const d of failing) {
    if (openIds.has(d.id)) continue;
    const a = await prisma.deviceAlert.create({
      data: { deviceId: d.id, kind: "playback_error_persistent", openedAt: now, silentSince: d.playbackErrorSince },
    });
    const label = `${d.assetId} · ${d.location.name}`;
    const text = `2 órája folyamatosan lejátszási hibát jelez (${d.playbackErrorSince ? timeFmt.format(d.playbackErrorSince) : "?"} óta): ${d.lastPlaybackError}`;
    const sent = await sendMail(
      { to: recipients, subject: `Tartós lejátszási hiba: ${label}`, text: `${label}: ${text}\nNézz rá képernyőképpel. Ha rendbe jön, külön e-mailt kapsz.\n${url()}` },
      { type: "DeviceAlert", id: a.id },
    );
    const pushed = await sendPush({ title: `Tartós lejátszási hiba: ${label}`, body: text, url: "/telefon", tag: `persistent-${d.id}` });
    if (sent || pushed > 0) await prisma.deviceAlert.update({ where: { id: a.id }, data: { mailedAt: now } });
  }

  const stillFailing = new Set(failing.map((d) => d.id));
  for (const a of open) {
    if (stillFailing.has(a.deviceId) || a.device.lastPlaybackError) continue;
    await prisma.deviceAlert.update({ where: { id: a.id }, data: { closedAt: now, resolution: "recovered" } });
    if (a.mailedAt) {
      const label = `${a.device.assetId} · ${a.device.location.name}`;
      const text = "A képernyő már nem jelez lejátszási hibát.";
      await sendMail({ to: recipients, subject: `Rendben: ${label}`, text: `${label}: ${text}\n${url()}` }, { type: "DeviceAlert", id: a.id });
      await sendPush({ title: `Rendben: ${label}`, body: text, url: "/telefon", tag: `persistent-${a.deviceId}` });
    }
  }
}
