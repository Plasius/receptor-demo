"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/audit/log";
import { verifyPassword } from "@/server/auth/password";
import { createSession, destroySession } from "@/server/auth/session";
import { homePathFor } from "@/lib/roles";
import { hasSecondFactor, isTrustedBrowser, startPendingLogin, twoFactorEnforced } from "@/server/auth/two-factor";
import { LOGIN_LIMITS, clearFailures, lockedForSec, recordFailure } from "@/server/auth/rate-limit";

/** An e-mail address (CMS users) or a user id (partner portal logins). */
const loginSchema = z.object({
  login: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(200),
});

export type LoginState = {
  error: string | null;
};

const INVALID = "Hibás felhasználónév vagy jelszó.";

/**
 * Compared against when the account does not exist (or is inactive), so every
 * failed login costs one bcrypt round and response time does not reveal
 * which e-mail addresses have accounts. A hash of a random string, cost 12.
 */
const DUMMY_HASH = "$2b$12$JVSYobZ7IF14yS2Tv2417u/ttYJZYUOcbMzOgXBFS0s/nUeBLCg0e";

async function clientIp(): Promise<string> {
  const h = await headers();
  // Caddy sets X-Forwarded-For; Next listens on 127.0.0.1 only, so it cannot be forged from outside.
  return h.get("x-forwarded-for")?.split(",")[0].trim() || h.get("x-real-ip") || "unknown";
}

export async function loginAction(_prevState: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    login: formData.get("login") ?? formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: "Adja meg a felhasználónevet és a jelszót." };
  }

  const { login, password } = parsed.data;
  const ip = await clientIp();
  const emailKey = `email:${login}`;
  const ipKey = `ip:${ip}`;

  const wait = Math.max(lockedForSec(emailKey), lockedForSec(ipKey));
  if (wait > 0) {
    return { error: `Túl sok sikertelen próbálkozás. Próbálja újra ${Math.ceil(wait / 60)} perc múlva.` };
  }

  const user = login.includes("@")
    ? await prisma.user.findUnique({ where: { email: login } })
    : await prisma.user.findUnique({ where: { username: login } });
  const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);

  // Inactive accounts get the same answer as a wrong password: the form must
  // not confirm that an address belongs to a (former) user.
  if (!user || !valid || !user.active) {
    recordFailure(emailKey, LOGIN_LIMITS.perEmail);
    recordFailure(ipKey, LOGIN_LIMITS.perIp);
    await writeAuditLog({
      userId: user?.id ?? null,
      action: "login_failed",
      entityType: "User",
      entityId: user?.id ?? login.slice(0, 120),
      changes: { ip: { old: null, new: ip } },
    });
    return { error: INVALID };
  }

  clearFailures(emailKey);

  // Two-factor (production only): password alone is not enough unless this browser is trusted.
  if (twoFactorEnforced() && (await hasSecondFactor(user.id)) && !(await isTrustedBrowser(user.id))) {
    await startPendingLogin(user.id);
    redirect("/login/masodik-lepes");
  }

  await createSession(user.id);
  await writeAuditLog({
    userId: user.id,
    action: "login",
    entityType: "User",
    entityId: user.id,
    changes: { ip: { old: null, new: ip } },
  });
  redirect(homePathFor(user.role));
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}
