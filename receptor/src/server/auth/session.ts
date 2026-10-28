import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import { prisma } from "@/server/db/client";
import type { AnyRole } from "@/lib/roles";

const SESSION_COOKIE = "receptor_session";
const SESSION_TTL_DAYS = 14;

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: AnyRole;
  active: boolean;
  /// Partner portal logins only.
  partnerId: string | null;
};

/**
 * The cookie carries a 256-bit random token; the database keeps only its
 * SHA-256 as `Session.id`. A leaked database or backup therefore holds no
 * usable session, and the token is unguessable (a cuid is not).
 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.session.create({
    data: { id: hashSessionToken(token), userId, expiresAt },
  });

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await prisma.session.deleteMany({ where: { id: hashSessionToken(token) } });
  }
  store.delete(SESSION_COOKIE);
}

/**
 * Signs a user out everywhere — after a password reset, a role change or
 * deactivation, so a stolen or stale session cannot outlive the change.
 */
export async function revokeUserSessions(userId: string): Promise<void> {
  await prisma.session.deleteMany({ where: { userId } });
}

/**
 * Az aktuális kérés bejelentkezett felhasználója, vagy null. `cache()`-elve,
 * hogy egy renderelési kör alatt csak egyszer kérdezze le az adatbázist.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { id: hashSessionToken(token) },
    include: { user: true },
  });

  if (!session || session.expiresAt < new Date()) {
    if (session) {
      await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
    }
    return null;
  }

  if (!session.user.active) return null;

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role as AnyRole,
    active: session.user.active,
    partnerId: session.user.partnerId,
  };
});
