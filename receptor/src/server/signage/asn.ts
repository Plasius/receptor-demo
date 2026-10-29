import "server-only";
import { gunzipSync } from "node:zlib";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Reader, type AsnResponse } from "mmdb-lib";
import { logger } from "@/server/logger";

/**
 * IP → internet provider (ASN), offline. The free DB-IP "IP to ASN Lite"
 * database (CC BY 4.0, attribution shown on Lejátszók → Lopásvédelem) is
 * downloaded once a month to storage/geo; lookups run in memory, so device
 * IPs are never sent to a third party.
 */

const GEO_DIR = path.join(process.env.STORAGE_ROOT ?? path.join(process.cwd(), "storage"), "geo");
const DB_FILE = path.join(GEO_DIR, "dbip-asn-lite.mmdb");
const REFRESH_AFTER_MS = 35 * 24 * 3600_000;

type AsnRecord = AsnResponse;
export type Provider = { asn: number; provider: string };

const globalForAsn = globalThis as unknown as { asnReader?: Reader<AsnRecord> | null; asnLoadedAt?: number };

/** Private, loopback and carrier-grade-NAT addresses have no provider. */
export function isPublicIp(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/, "");
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(v4);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    return true;
  }
  const lower = ip.toLowerCase();
  return !(lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80"));
}

async function loadReader(): Promise<Reader<AsnRecord> | null> {
  if (globalForAsn.asnReader !== undefined && Date.now() - (globalForAsn.asnLoadedAt ?? 0) < 24 * 3600_000) {
    return globalForAsn.asnReader;
  }
  try {
    globalForAsn.asnReader = new Reader<AsnRecord>(await readFile(DB_FILE));
  } catch {
    globalForAsn.asnReader = null;
  }
  globalForAsn.asnLoadedAt = Date.now();
  return globalForAsn.asnReader;
}

/** The provider of a public IP, or null (private IP, unknown, or no database yet). */
export async function lookupProvider(ip: string | null): Promise<Provider | null> {
  if (!ip || !isPublicIp(ip)) return null;
  const reader = await loadReader();
  if (!reader) return null;
  try {
    const rec = reader.get(ip.replace(/^::ffff:/, ""));
    if (!rec?.autonomous_system_number) return null;
    return { asn: rec.autonomous_system_number, provider: rec.autonomous_system_organization ?? `AS${rec.autonomous_system_number}` };
  } catch {
    return null;
  }
}

/** Downloads this month's database (or last month's, early in a month) unless the file is fresh. */
export async function refreshAsnDatabase(now = new Date(), force = false): Promise<boolean> {
  if (!force) {
    const info = await stat(DB_FILE).catch(() => null);
    if (info && now.getTime() - info.mtimeMs < REFRESH_AFTER_MS) return false;
  }
  await mkdir(GEO_DIR, { recursive: true });
  for (const back of [0, 1]) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const month = d.toISOString().slice(0, 7);
    const url = `https://download.db-ip.com/free/dbip-asn-lite-${month}.mmdb.gz`;
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = gunzipSync(Buffer.from(await res.arrayBuffer()));
      new Reader<AsnRecord>(buf); // refuse a broken file before it replaces the old one
      await writeFile(`${DB_FILE}.tmp`, buf);
      await rename(`${DB_FILE}.tmp`, DB_FILE);
      globalForAsn.asnReader = undefined;
      logger.info({ month }, "ASN adatbázis frissítve");
      return true;
    } catch (e) {
      logger.warn({ err: e, url }, "ASN adatbázis letöltési hiba");
    }
  }
  return false;
}
