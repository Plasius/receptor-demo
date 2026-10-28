import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { hashPassword } from "@/server/auth/password";
import { resetRateLimits } from "@/server/auth/rate-limit";

process.env.SETTINGS_ENCRYPTION_KEY ??= "test-key-for-two-factor";

// Request-scoped Next APIs, as in auth.test.ts.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.9", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { loginAction } = await import("@/server/auth/actions");
const { verifyCodeLoginAction } = await import("@/server/auth/two-factor-actions");
const tf = await import("@/server/auth/two-factor");
const { encryptSecret } = await import("@/server/settings/crypto");

const PASSWORD = "correct horse battery";
let n = 0;
async function admin(withTotp: boolean) {
  n += 1;
  const secret = tf.generateTotpSecret();
  const user = await prisma.user.create({
    data: {
      email: `2fa-${Date.now()}-${n}@example.test`,
      name: "Admin",
      role: "admin",
      passwordHash: await hashPassword(PASSWORD),
      ...(withTotp ? { totpSecretEncrypted: encryptSecret(secret), totpEnabledAt: new Date() } : {}),
    },
  });
  return { user, secret };
}

async function run(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "returned";
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("REDIRECT")) return e.message;
    throw e;
  }
}
const login = (email: string) => {
  const fd = new FormData();
  fd.set("login", email);
  fd.set("password", PASSWORD);
  return run(() => loginAction({ error: null }, fd));
};
const sessions = (userId: string) => prisma.session.count({ where: { userId } });
const step = () => Math.floor(Date.now() / 30_000);

beforeEach(() => {
  jar.clear();
  resetRateLimits();
});
afterEach(() => {
  delete process.env.TWO_FACTOR;
});

describe("TOTP", () => {
  it("matches the RFC 6238 test vector", () => {
    // Secret "12345678901234567890", T = 59 s → step 1 → 94287082 (8 digits) → 287082 (6).
    const secret = tf.base32Encode(Buffer.from("12345678901234567890"));
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(tf.totpCode(secret, 1)).toBe("287082");
  });

  it("accepts ±1 step for clock drift and never the same step twice", () => {
    const secret = tf.generateTotpSecret();
    const now = new Date();
    const s = Math.floor(now.getTime() / 30_000);
    expect(tf.verifyTotp(secret, tf.totpCode(secret, s - 1), now, null)).toBe(s - 1);
    expect(tf.verifyTotp(secret, tf.totpCode(secret, s - 2), now, null)).toBeNull();
    expect(tf.verifyTotp(secret, tf.totpCode(secret, s), now, s)).toBeNull();
  });
});

describe("login with two-factor", () => {
  it("switch off (staging, tests): the password alone logs in, even for an enrolled admin", async () => {
    const { user } = await admin(true);
    expect(await login(user.email)).toBe("REDIRECT /dashboard");
    expect(await sessions(user.id)).toBe(1);
  });

  it("switch on: no session after the password; the code finishes the login; a used code is refused", async () => {
    process.env.TWO_FACTOR = "on";
    const { user, secret } = await admin(true);
    expect(await login(user.email)).toBe("REDIRECT /login/masodik-lepes");
    expect(await sessions(user.id)).toBe(0);

    const code = tf.totpCode(secret, step());
    expect(await run(() => verifyCodeLoginAction("000000", false))).toBe("returned");
    expect(await run(() => verifyCodeLoginAction(code, false))).toBe("REDIRECT /dashboard");
    expect(await sessions(user.id)).toBe(1);

    jar.clear();
    expect(await login(user.email)).toBe("REDIRECT /login/masodik-lepes");
    expect(await run(() => verifyCodeLoginAction(code, false))).toBe("returned"); // replay refused
  });

  it("a trusted browser skips the second step for 30 days; an admin without 2FA is unaffected", async () => {
    process.env.TWO_FACTOR = "on";
    const { user, secret } = await admin(true);
    await login(user.email);
    await run(() => verifyCodeLoginAction(tf.totpCode(secret, step()), true));
    expect(await prisma.trustedDevice.count({ where: { userId: user.id } })).toBe(1);
    const trusted = jar.get("receptor_trusted")!;
    jar.clear();
    jar.set("receptor_trusted", trusted);
    expect(await login(user.email)).toBe("REDIRECT /dashboard");

    const plain = await admin(false);
    jar.clear();
    expect(await login(plain.user.email)).toBe("REDIRECT /dashboard");
  });

  it("recovery codes work once each", { timeout: 30_000 }, async () => {
    process.env.TWO_FACTOR = "on";
    const { user } = await admin(true);
    const [first] = await tf.regenerateRecoveryCodes(user.id);
    await login(user.email);
    expect(await run(() => verifyCodeLoginAction(first, false))).toBe("REDIRECT /dashboard");
    jar.clear();
    await login(user.email);
    expect(await run(() => verifyCodeLoginAction(first, false))).toBe("returned");
  });
});
