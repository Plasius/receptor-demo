import "server-only";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { writeAuditLog } from "@/server/audit/log";
import { getSetting } from "@/server/settings/service";
import { sendMail } from "@/server/mail/send";
import { sendPush } from "@/server/push/send";
import { lookupProvider } from "@/server/signage/asn";

/**
 * Anti-theft (docs/plan-anti-theft.md): went-dark e-mail, stolen-screen alert
 * (a heartbeat from a provider the screen never used), IP history, the
 * player-reported asset register and tamper log.
 *
 * Nothing here reads or writes device credentials: marking a screen stolen
 * never revokes it (it has to keep calling home for the IP trail).
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600_000;
/** An IP stretch's lastAt is refreshed at most this often (one write per ~5 heartbeats). */
const IP_TOUCH_MS = 5 * MINUTE_MS;
export const DEFAULT_OFFLINE_MINUTES = 30;
/** A screen dark longer than this when its alert opens (e.g. on first deploy) gets no mail. */
const MAIL_ONLY_IF_DARK_WITHIN_MS = DAY_MS;
const KEEP_MS = 90 * DAY_MS;
/**
 * A new screen is set up over the technician's phone hotspot, then moved to the
 * site's own internet: every provider seen this soon after registration is home,
 * never a theft alert (2026-10-30, DEMO-20-1 / 09-1 installs).
 */
const LEARNING_WINDOW_MS = DAY_MS;

const appUrl = () => process.env.APP_URL ?? "https://receptor.example.com";

const timeFmt = new Intl.DateTimeFormat("hu-HU", {
  timeZone: "Europe/Budapest",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const hhmmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Budapest", hour: "2-digit", minute: "2-digit", hour12: false });

export const EVENT_LABELS: Record<string, string> = {
  boot: "Bekapcsolás",
  shutdown_clean: "Szabályos leállítás",
  power_loss: "Áramszünet (váratlan leállás)",
  usb_attached: "USB eszköz csatlakoztatva",
  adb_connected: "Hibakereső (adb) kapcsolat",
  adb_disconnected: "Hibakereső (adb) kapcsolat vége",
  adb_enabled: "USB-hibakeresés bekapcsolva",
  adb_disabled: "USB-hibakeresés kikapcsolva",
  pin_ok: "Karbantartó PIN — helyes",
  pin_failed: "Karbantartó PIN — hibás",
};

// ── Settings ─────────────────────────────────────────────────────────────

export type AlertSettings = { offlineMinutes: number; quietFrom: string | null; quietTo: string | null; recipients: string[] };

export async function getAlertSettings(): Promise<AlertSettings> {
  const [minutes, quietFrom, quietTo, recipients] = await Promise.all([
    getSetting("alerts.offlineMinutes"),
    getSetting("alerts.quietFrom"),
    getSetting("alerts.quietTo"),
    getSetting("alerts.recipients"),
  ]);
  const list = (recipients ?? process.env.ALERT_TO ?? "")
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    offlineMinutes: Math.max(5, Number(minutes) || DEFAULT_OFFLINE_MINUTES),
    quietFrom: quietFrom || null,
    quietTo: quietTo || null,
    recipients: list,
  };
}

/** True inside the quiet hours (Budapest time); a window may cross midnight (22:00–06:00). */
export function inQuietHours(now: Date, from: string | null, to: string | null): boolean {
  if (!from || !to || from === to) return false;
  const t = hhmmFmt.format(now);
  return from < to ? t >= from && t < to : t >= from || t < to;
}

// ── Heartbeat: IP history + stolen-screen alert ──────────────────────────

/** Called on every heartbeat. Never throws: anti-theft must not break a heartbeat. */
export async function trackNetwork(deviceId: string, ip: string | null, networkType: string | null, now: Date): Promise<void> {
  if (!ip) return;
  try {
    const last = await prisma.deviceIpSession.findFirst({ where: { deviceId }, orderBy: { lastAt: "desc" } });
    if (last && last.ip === ip) {
      if (now.getTime() - last.lastAt.getTime() >= IP_TOUCH_MS) {
        // No provider yet (e.g. the IP came in before the database finished
        // downloading at start-up): try again, then check it as a new IP would be.
        const provider = last.provider ? null : await lookupProvider(ip);
        await prisma.deviceIpSession.update({
          where: { id: last.id },
          data: { lastAt: now, ...(provider ? { asn: provider.asn, provider: provider.provider } : {}) },
        });
        if (provider) await checkProvider(deviceId, ip, networkType, provider, now);
      }
      return;
    }
    // A new IP: look up its provider and check it against the screen's baseline.
    const provider = await lookupProvider(ip);
    await prisma.deviceIpSession.create({
      data: { deviceId, ip, asn: provider?.asn, provider: provider?.provider, networkType, firstAt: now, lastAt: now },
    });
    if (provider) await checkProvider(deviceId, ip, networkType, provider, now);
  } catch (e) {
    logger.warn({ err: e, deviceId }, "lopásvédelem: hálózatkövetési hiba");
  }
}

async function checkProvider(
  deviceId: string,
  ip: string,
  networkType: string | null,
  provider: { asn: number; provider: string },
  now: Date,
): Promise<void> {
  const [known, registration] = await Promise.all([
    prisma.deviceNetworkSeen.findMany({ where: { deviceId } }),
    prisma.device.findUnique({ where: { id: deviceId }, select: { registeredAt: true } }),
  ]);
  const sinceRegistered = registration?.registeredAt ? now.getTime() - registration.registeredAt.getTime() : -1;
  const learning = sinceRegistered >= 0 && sinceRegistered < LEARNING_WINDOW_MS;
  // Same ASN, or the same company under another ASN (carriers renumber), is home.
  if (learning || known.length === 0 || known.some((k) => k.asn === provider.asn || k.provider === provider.provider)) {
    // The first provider a screen is seen on becomes its baseline.
    await prisma.deviceNetworkSeen.upsert({
      where: { deviceId_asn: { deviceId, asn: provider.asn } },
      create: { deviceId, asn: provider.asn, provider: provider.provider, firstSeenAt: now, lastSeenAt: now },
      update: { lastSeenAt: now },
    });
    return;
  }
  const open = await prisma.deviceAlert.findFirst({
    where: { deviceId, kind: "foreign_network", asn: provider.asn, closedAt: null },
  });
  if (open) return;

  const alert = await prisma.deviceAlert.create({
    data: { deviceId, kind: "foreign_network", openedAt: now, ip, asn: provider.asn, provider: provider.provider, networkType },
  });
  await writeAuditLog({
    userId: null,
    action: "alert",
    entityType: "Device",
    entityId: deviceId,
    changes: { idegenHalozat: { old: known.map((k) => k.provider).join(", "), new: `${provider.provider} (${ip})` } },
  });

  const device = await deviceLabel(deviceId);
  const settings = await getAlertSettings();
  const usual = known.map((k) => k.provider).join(", ");
  const sent = await sendMail(
    {
      to: settings.recipients,
      subject: `LOPÁSGYANÚ: ${device} — idegen hálózatról jelentkezett`,
      text: [
        `${device} egy eddig sosem használt internetszolgáltatón keresztül jelentkezett.`,
        "",
        `Idő: ${timeFmt.format(now)}`,
        `IP-cím: ${ip}`,
        `Szolgáltató: ${provider.provider} (AS${provider.asn})${networkType ? ` · ${networkType}` : ""}`,
        `Megszokott szolgáltató(k): ${usual}`,
        "",
        "Ha ez várt változás (pl. routercsere), a Lejátszók → Lopásvédelem fülön „Elfogad”.",
        "Ha lopás: ugyanott „Lopás” — onnantól minden IP-cím és időpont megmarad a rendőrségnek.",
        `${appUrl()}/lejatszok`,
      ].join("\n"),
    },
    { type: "DeviceAlert", id: alert.id },
  );
  const pushed = await sendPush({
    title: `LOPÁSGYANÚ: ${device}`,
    body: `Idegen hálózatról jelentkezett: ${provider.provider}, ${ip} (${timeFmt.format(now)})`,
    url: "/lejatszok",
    tag: `alert-${alert.id}`,
  });
  // mailedAt = "notified" (by e-mail or push).
  if (sent || pushed > 0) await prisma.deviceAlert.update({ where: { id: alert.id }, data: { mailedAt: now } });
}

async function deviceLabel(deviceId: string): Promise<string> {
  const d = await prisma.device.findUnique({ where: { id: deviceId }, include: { location: true } });
  return d ? `${d.assetId} · ${d.location.name}` : deviceId;
}

// ── Went-dark e-mail (scheduler, every 5 minutes) ────────────────────────

export async function checkOfflineDevices(now = new Date()): Promise<void> {
  const settings = await getAlertSettings();
  const cutoff = new Date(now.getTime() - settings.offlineMinutes * MINUTE_MS);

  const devices = await prisma.device.findMany({
    where: { active: true, playerSecretHash: { not: null }, lastSeenAt: { not: null } },
    select: {
      id: true,
      assetId: true,
      lastSeenAt: true,
      theftReportedAt: true,
      lastConnectivityRebootAt: true,
      location: { select: { name: true } },
      alerts: { where: { kind: "offline", closedAt: null } },
    },
  });

  for (const d of devices) {
    const silent = d.lastSeenAt! < cutoff;
    const open = d.alerts[0];
    const label = `${d.assetId} · ${d.location.name}`;

    if (silent && !open && !d.theftReportedAt) {
      await prisma.deviceAlert.create({ data: { deviceId: d.id, kind: "offline", openedAt: now, silentSince: d.lastSeenAt } });
      continue;
    }
    if (!silent && open) {
      await prisma.deviceAlert.update({ where: { id: open.id }, data: { closedAt: now, resolution: "back_online" } });
      if (open.mailedAt) {
        // Player v94+ reboots itself after 30 minutes without a connection: say so if it did during this outage.
        const selfReboot =
          d.lastConnectivityRebootAt && d.lastConnectivityRebootAt >= (open.silentSince ?? open.openedAt)
            ? ` A lejátszó közben kapcsolatvesztés miatt újraindította magát (${timeFmt.format(d.lastConnectivityRebootAt)}).`
            : "";
        await sendMail(
          {
            to: settings.recipients,
            subject: `Újra él: ${label}`,
            text: `${label} újra jelentkezik (${timeFmt.format(d.lastSeenAt!)}). Kiesés kezdete: ${timeFmt.format(
              open.silentSince ?? open.openedAt,
            )}.${selfReboot}\n${appUrl()}/lejatszok`,
          },
          { type: "DeviceAlert", id: open.id },
        );
        await sendPush({
          title: `Újra él: ${label}`,
          body: `Újra jelentkezik (${timeFmt.format(d.lastSeenAt!)}); kiesés kezdete ${timeFmt.format(open.silentSince ?? open.openedAt)}.${selfReboot}`,
          url: "/telefon",
          tag: `offline-${d.id}`,
        });
      }
    }
  }

  // Mails for open incidents: held back during quiet hours, skipped for
  // screens that were already long dark when their incident opened.
  if (inQuietHours(now, settings.quietFrom, settings.quietTo)) return;
  const pending = await prisma.deviceAlert.findMany({
    where: {
      kind: "offline",
      closedAt: null,
      mailedAt: null,
      silentSince: { gt: new Date(now.getTime() - MAIL_ONLY_IF_DARK_WITHIN_MS) },
    },
    include: { device: { include: { location: true } } },
  });
  for (const a of pending) {
    const label = `${a.device.assetId} · ${a.device.location.name}`;
    const lastEvent = await prisma.deviceEvent.findFirst({ where: { deviceId: a.deviceId }, orderBy: { at: "desc" } });
    const sent = await sendMail(
      {
        to: settings.recipients,
        subject: `Nem jelentkezik: ${label}`,
        text: [
          `${label} ${timeFmt.format(a.silentSince!)} óta nem jelentkezik.`,
          lastEvent
            ? `Utolsó eszközesemény: ${EVENT_LABELS[lastEvent.type] ?? lastEvent.type} (${timeFmt.format(lastEvent.at)})`
            : "",
          "Ha visszajön, külön e-mailt kapsz.",
          `${appUrl()}/lejatszok`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
      { type: "DeviceAlert", id: a.id },
    );
    const pushed = await sendPush({
      title: `Nem jelentkezik: ${label}`,
      body: `${timeFmt.format(a.silentSince!)} óta csend.${lastEvent ? ` Utolsó esemény: ${EVENT_LABELS[lastEvent.type] ?? lastEvent.type}.` : ""}`,
      url: "/telefon",
      // Same tag as "újra él", so the phone replaces the warning when the screen is back.
      tag: `offline-${a.deviceId}`,
    });
    if (sent || pushed > 0) await prisma.deviceAlert.update({ where: { id: a.id }, data: { mailedAt: now } });
  }
}

// ── Heartbeat: asset register + tamper log (player release) ─────────────

export type HardwareReport = { serial?: string; wifiMac?: string; ethMac?: string; model?: string };

export async function recordHardware(deviceId: string, hw: HardwareReport, now: Date): Promise<void> {
  try {
    const before = await prisma.device.findUnique({
      where: { id: deviceId },
      select: { hwSerial: true, hwWifiMac: true, hwEthMac: true, hwModel: true },
    });
    if (!before) return;
    const next = {
      hwSerial: hw.serial ?? before.hwSerial,
      hwWifiMac: hw.wifiMac?.toLowerCase() ?? before.hwWifiMac,
      hwEthMac: hw.ethMac?.toLowerCase() ?? before.hwEthMac,
      hwModel: hw.model ?? before.hwModel,
    };
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    for (const k of Object.keys(next) as (keyof typeof next)[]) {
      if (before[k] !== null && before[k] !== next[k]) changes[k] = { old: before[k], new: next[k] };
    }
    await prisma.device.update({ where: { id: deviceId }, data: { ...next, hwReportedAt: now } });
    // A changed serial/MAC is only logged — no alert (out of scope by decision).
    if (Object.keys(changes).length > 0) {
      await writeAuditLog({ userId: null, action: "update", entityType: "Device", entityId: deviceId, changes });
    }
  } catch (e) {
    logger.warn({ err: e, deviceId }, "lopásvédelem: hardverazonosító mentési hiba");
  }
}

export type DeviceEventReport = { id: string; type: string; at: string; detail?: string };

/** Stores the player's events (resends are ignored) and returns the ids it may forget. */
export async function recordDeviceEvents(deviceId: string, events: DeviceEventReport[]): Promise<string[]> {
  if (events.length === 0) return [];
  try {
    const existing = await prisma.deviceEvent.findMany({
      where: { deviceId, eventId: { in: events.map((e) => e.id) } },
      select: { eventId: true },
    });
    const seen = new Set(existing.map((e) => e.eventId));
    const fresh = events.filter((e, i) => !seen.has(e.id) && events.findIndex((x) => x.id === e.id) === i);
    if (fresh.length > 0) {
      await prisma.deviceEvent.createMany({
        data: fresh.map((e) => ({ deviceId, eventId: e.id, type: e.type, at: new Date(e.at), detail: e.detail ?? null })),
      });
      for (const type of ALERTING_EVENTS) {
        const batch = fresh.filter((e) => e.type === type);
        if (batch.length > 0) await notifyTamper(deviceId, type, batch);
      }
    }
    return events.map((e) => e.id);
  } catch (e) {
    logger.warn({ err: e, deviceId }, "lopásvédelem: eszközesemény mentési hiba");
    return [];
  }
}

/** A plug-in within this long after the previous one of the same kind is the same visit: no new notification. */
const TAMPER_BURST_MS = 30 * MINUTE_MS;

/** Events that mail and push (user, 2026-12-07); every other event is only logged. */
const ALERTING_EVENTS = ["usb_attached", "adb_connected"] as const;
const TAMPER_TITLE: Record<(typeof ALERTING_EVENTS)[number], string> = {
  usb_attached: "USB csatlakoztatás",
  adb_connected: "HIBAKERESŐ (ADB) KAPCSOLAT",
};

/** `serial=<value>` in an event's detail (player-api.md, 2026-12-07); null if the player could not read it. */
export function usbSerialOf(detail: string | null | undefined): string | null {
  const m = detail?.match(/(?:^|;\s*)serial=([^;]+)/);
  const v = m?.[1].trim();
  return v ? v : null;
}

/**
 * Something was plugged into a screen's USB port, or a debug (adb) connection opened
 * (user, 2026-12-07): one mail + push per burst — a phone being charged reconnects dozens of
 * times (DEMO-05-2, 3 Dec), so one within 30 minutes of the screen's previous one of the same
 * kind adds nothing. When the player sends the phone's serial, the mail says where and when the
 * same phone was seen before. Never throws.
 */
export async function notifyTamper(
  deviceId: string,
  type: (typeof ALERTING_EVENTS)[number],
  batch: DeviceEventReport[],
): Promise<void> {
  try {
    const sorted = [...batch].sort((a, b) => a.at.localeCompare(b.at));
    const first = new Date(sorted[0].at);
    const ids = batch.map((e) => e.id);
    const earlier = await prisma.deviceEvent.findFirst({
      where: { deviceId, type, eventId: { notIn: ids }, at: { gte: new Date(first.getTime() - TAMPER_BURST_MS), lte: first } },
    });
    if (earlier) return;

    const device = await deviceLabel(deviceId);
    const names = [...new Set(sorted.map((e) => e.detail).filter(Boolean))].join(" | ") || "nincs részlet";
    const when = timeFmt.format(first);
    const count = sorted.length > 1 ? ` (${sorted.length}× ebben a jelentésben)` : "";

    // The same phone seen before (any screen), by its USB serial.
    const seenLines: string[] = [];
    for (const serial of new Set(sorted.map((e) => usbSerialOf(e.detail)).filter((x): x is string => !!x))) {
      const before = await prisma.deviceEvent.findMany({
        where: { detail: { contains: `serial=${serial}` }, NOT: { deviceId, eventId: { in: ids } } },
        orderBy: { at: "asc" },
        include: { device: { select: { assetId: true } } },
      });
      if (before.length === 0) {
        seenLines.push(`Telefon ${serial}: most látjuk először.`);
      } else {
        const where = [...new Set(before.map((b) => b.device.assetId))].join(", ");
        seenLines.push(
          `Telefon ${serial}: már járt itt — ${before.length} korábbi esemény (${where}), először ${timeFmt.format(before[0].at)}, utoljára ${timeFmt.format(before[before.length - 1].at)}.`,
        );
      }
    }

    const title = TAMPER_TITLE[type];
    const lead =
      type === "adb_connected"
        ? `Hibakereső (adb) kapcsolat nyílt ${device} lejátszóra. Ezzel a lejátszó távolról vezérelhető — ha nem karbantartás, azonnal nézz rá.`
        : `Valamit csatlakoztattak ${device} USB-portjára.`;
    const settings = await getAlertSettings();
    await sendMail(
      {
        to: settings.recipients,
        subject: `${title}: ${device}`,
        text: [
          lead,
          "",
          `Idő: ${when}${count}`,
          `Részletek: ${names}`,
          ...seenLines,
          "",
          "A további ilyen események 30 percen belül nem küldenek újabb értesítést; mind látszik a Lejátszók → Lopásvédelem eszköznaplójában.",
          `${appUrl()}/lejatszok`,
        ].join("\n"),
      },
      { type: "Device", id: deviceId },
    );
    await sendPush({
      title: `${title}: ${device}`,
      body: [`${names} · ${when}${count}`, ...seenLines].join(" "),
      url: "/lejatszok",
      tag: `${type}-${deviceId}`,
    });
  } catch (e) {
    logger.warn({ err: e, deviceId }, "lopásvédelem: értesítési hiba (USB/adb)");
  }
}

// ── Retention (scheduler, hourly) ────────────────────────────────────────

/** IP history and tamper log: 90 days, except a stolen screen's IP history (kept for the police). */
export async function purgeAntiTheftHistory(now = new Date()): Promise<void> {
  const before = new Date(now.getTime() - KEEP_MS);
  await prisma.deviceIpSession.deleteMany({ where: { lastAt: { lt: before }, device: { theftReportedAt: null } } });
  await prisma.deviceEvent.deleteMany({ where: { at: { lt: before } } });
}

// ── Lejátszók → Lopásvédelem ─────────────────────────────────────────────

export async function getAntiTheftView() {
  const [devices, openAlerts, recentAlerts, events, settings] = await Promise.all([
    prisma.device.findMany({
      orderBy: { assetId: "asc" },
      include: {
        location: { include: { network: true } },
        networksSeen: { orderBy: { firstSeenAt: "asc" } },
        ipSessions: { orderBy: { lastAt: "desc" }, take: 50 },
      },
    }),
    prisma.deviceAlert.findMany({ where: { closedAt: null }, orderBy: { openedAt: "desc" }, include: { device: { include: { location: true } } } }),
    prisma.deviceAlert.findMany({
      where: { closedAt: { not: null } },
      orderBy: { closedAt: "desc" },
      take: 20,
      include: { device: { include: { location: true } } },
    }),
    // Nightly restarts add ~2 events per screen per day (hidden by default in the log), so read enough to leave room for the rest.
    prisma.deviceEvent.findMany({ orderBy: { at: "desc" }, take: 1500, include: { device: { select: { assetId: true } } } }),
    getAlertSettings(),
  ]);
  return { devices, openAlerts, recentAlerts, events, settings };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";

/** Asset register for police / insurer (Excel-friendly CSV). */
export async function assetRegisterCsv(): Promise<string> {
  const devices = await prisma.device.findMany({
    orderBy: { assetId: "asc" },
    include: { location: { include: { network: true } }, deviceType: true },
  });
  return toCsv([
    ["Azonosító", "Helyszín", "Cím", "Hálózat", "Típus", "Gyári szám", "Wi-Fi MAC", "Ethernet MAC", "Modell", "Router", "SIM", "Regisztrálva", "Hardveradat frissítve", "Ellopottként jelölve"],
    ...devices.map((d) => [
      d.assetId,
      d.location.name,
      [d.location.city, d.location.address].filter(Boolean).join(", "),
      d.location.network.name,
      d.deviceType.name,
      d.hwSerial,
      d.hwWifiMac,
      d.hwEthMac,
      d.hwModel,
      d.routerIdentifier,
      d.simIdentifier,
      d.registeredAt,
      d.hwReportedAt,
      d.theftReportedAt,
    ]),
  ]);
}

/** One screen's IP history — for the police to ask the provider who held an IP when. */
export async function ipHistoryCsv(deviceId: string): Promise<{ assetId: string; csv: string } | null> {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    include: { ipSessions: { orderBy: { firstAt: "asc" } } },
  });
  if (!device) return null;
  return {
    assetId: device.assetId,
    csv: toCsv([
      ["Azonosító", "IP-cím", "Szolgáltató", "ASN", "Kapcsolat", "Első jelentkezés (UTC)", "Utolsó jelentkezés (UTC)"],
      ...device.ipSessions.map((s) => [device.assetId, s.ip, s.provider, s.asn ? `AS${s.asn}` : "", s.networkType, s.firstAt, s.lastAt]),
    ]),
  };
}
