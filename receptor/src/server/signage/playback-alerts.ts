import "server-only";
import { prisma } from "@/server/db/client";
import { sendMail } from "@/server/mail/send";
import { sendPush } from "@/server/push/send";
import { getAlertSettings, inQuietHours } from "@/server/signage/anti-theft";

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
