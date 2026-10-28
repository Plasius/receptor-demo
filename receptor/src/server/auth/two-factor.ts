import "server-only";
import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import { cookies, headers } from "next/headers";
import { prisma } from "@/server/db/client";
import bcrypt from "bcryptjs";

/**
 * Two-factor login (docs/plan-2fa.md). Production only: nothing here is
 * enforced unless TWO_FACTOR="on" (set only in production's .env), so staging
 * — a copy of the production database — and the tests log in with the
 * password alone even though the enrolled secrets are copied there too.
 *
 * Second factors: a passkey (Touch ID on a Mac) or a 6-digit authenticator
 * code (TOTP, RFC 6238), plus single-use recovery codes. A browser can be
 * trusted for 30 days, after which it only needs the password.
 */

export function twoFactorEnforced(): boolean {
  return process.env.TWO_FACTOR === "on";
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const secureCookie = () => process.env.NODE_ENV === "production";

// ── TOTP (RFC 6238: HMAC-SHA1, 30 s steps, 6 digits) ─────────────────────

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SEC = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("invalid base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpCode(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", base32Decode(secretB32)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const bin = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(bin).padStart(6, "0");
}

/**
 * The time step a code matches (current ±1 for clock drift), or null. A step
 * at or before `lastStep` is refused, so a code can never be used twice.
 */
export function verifyTotp(secretB32: string, code: string, now: Date, lastStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now.getTime() / 1000 / STEP_SEC);
  for (const step of [current - 1, current, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (totpCode(secretB32, step) === code) return step;
  }
  return null;
}

export function totpUri(account: string, secretB32: string): string {
  const label = encodeURIComponent(`Receptor:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=Receptor&algorithm=SHA1&digits=6&period=${STEP_SEC}`;
}

// ── Recovery codes ───────────────────────────────────────────────────────

const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Replaces the user's recovery codes; returns the new ones in plain text (shown once). */
export async function regenerateRecoveryCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () => {
    const part = () => Array.from({ length: 4 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join("");
    return `${part()}-${part()}`;
  });
  // Cost 10, not 12 as for passwords: a code is random (~40 bits) and checking
  // one may compare against up to ten hashes at login.
  const hashes = await Promise.all(codes.map((c) => bcrypt.hash(c, 10)));
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({ data: hashes.map((codeHash) => ({ userId, codeHash })) }),
  ]);
  return codes;
}

/** Spends a recovery code; true if it was valid and unused. */
export async function redeemRecoveryCode(userId: string, code: string): Promise<boolean> {
  const normalized = code.trim().toLowerCase();
  if (!/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(normalized)) return false;
  const unused = await prisma.recoveryCode.findMany({ where: { userId, usedAt: null } });
  for (const r of unused) {
    if (await bcrypt.compare(normalized, r.codeHash)) {
      await prisma.recoveryCode.update({ where: { id: r.id }, data: { usedAt: new Date() } });
      return true;
    }
  }
  return false;
}

// ── Who needs a second step ──────────────────────────────────────────────

export async function hasSecondFactor(userId: string): Promise<boolean> {
  const [user, passkeys] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } }),
    prisma.passkeyCredential.count({ where: { userId } }),
  ]);
  return Boolean(user?.totpEnabledAt) || passkeys > 0;
}

// ── Trusted computers (30 days) ──────────────────────────────────────────

const TRUSTED_COOKIE = "receptor_trusted";
const TRUST_DAYS = 30;

export async function isTrustedBrowser(userId: string): Promise<boolean> {
  const token = (await cookies()).get(TRUSTED_COOKIE)?.value;
  if (!token) return false;
  const row = await prisma.trustedDevice.findUnique({ where: { id: sha256(token) } });
  if (!row || row.userId !== userId || row.expiresAt < new Date()) return false;
  await prisma.trustedDevice.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
  return true;
}

function browserLabel(ua: string): string {
  const os = /Mac OS X/.test(ua) ? "Mac" : /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : "Egyéb";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "böngésző";
  return `${browser} · ${os}`;
}

export async function trustThisBrowser(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TRUST_DAYS * 24 * 3600_000);
  const ua = (await headers()).get("user-agent") ?? "";
  await prisma.trustedDevice.create({ data: { id: sha256(token), userId, label: browserLabel(ua), expiresAt } });
  (await cookies()).set(TRUSTED_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie(),
    path: "/",
    expires: expiresAt,
  });
}

// ── A login waiting for its second step ──────────────────────────────────

const PENDING_COOKIE = "receptor_2fa";
const PENDING_MS = 5 * 60_000;

/** Password checked, no session yet: remember who, for 5 minutes, in an httpOnly cookie. */
export async function startPendingLogin(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await prisma.authChallenge.deleteMany({ where: { userId, kind: "pending_login" } });
  await prisma.authChallenge.create({
    data: { id: sha256(token), userId, kind: "pending_login", expiresAt: new Date(Date.now() + PENDING_MS) },
  });
  (await cookies()).set(PENDING_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie(),
    path: "/",
    maxAge: PENDING_MS / 1000,
  });
}

/** The user whose password was just checked, if their 5 minutes are not up. */
export async function getPendingUserId(): Promise<string | null> {
  const token = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!token) return null;
  const row = await prisma.authChallenge.findUnique({ where: { id: sha256(token) } });
  if (!row || row.kind !== "pending_login" || row.expiresAt < new Date()) return null;
  return row.userId;
}

export async function clearPendingLogin(): Promise<void> {
  const store = await cookies();
  const token = store.get(PENDING_COOKIE)?.value;
  if (token) await prisma.authChallenge.deleteMany({ where: { id: sha256(token) } });
  store.delete(PENDING_COOKIE);
}

// ── Passkeys: relying party from the request ─────────────────────────────

/**
 * The site's own name and address for WebAuthn. Next listens on 127.0.0.1
 * behind Caddy, so the forwarded host is Caddy's, not the browser's choice.
 */
export async function relyingParty(): Promise<{ rpID: string; origin: string }> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return { rpID: host.split(":")[0], origin: `${proto}://${host}` };
}

/** Stores a passkey challenge (one per user and purpose, 5 minutes). */
export async function saveChallenge(userId: string, kind: "passkey_register" | "passkey_login", challenge: string) {
  await prisma.authChallenge.deleteMany({ where: { userId, kind } });
  await prisma.authChallenge.create({
    data: { id: randomBytes(16).toString("hex"), userId, kind, challenge, expiresAt: new Date(Date.now() + PENDING_MS) },
  });
}

/** Takes (and deletes) the user's current passkey challenge of that kind. */
export async function takeChallenge(userId: string, kind: "passkey_register" | "passkey_login"): Promise<string | null> {
  const row = await prisma.authChallenge.findFirst({ where: { userId, kind }, orderBy: { createdAt: "desc" } });
  await prisma.authChallenge.deleteMany({ where: { userId, kind } });
  return row && row.expiresAt > new Date() ? row.challenge : null;
}
