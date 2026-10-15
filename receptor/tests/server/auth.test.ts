import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { hashPassword } from "@/server/auth/password";
import { resetRateLimits } from "@/server/auth/rate-limit";

// Minimal stand-ins for the request-scoped Next APIs the auth code uses.
const jar = new Map<string, string>();
let forwardedFor = "203.0.113.7";
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ "x-forwarded-for": forwardedFor }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const { loginAction } = await import("@/server/auth/actions");
const { getCurrentUser, hashSessionToken, revokeUserSessions } = await import("@/server/auth/session");

const PASSWORD = "correct horse battery";
let n = 0;
async function makeUser(opts: { active?: boolean } = {}) {
  n += 1;
  return prisma.user.create({
    data: {
      email: `auth-${Date.now()}-${n}@example.test`,
      name: "Auth Teszt",
      role: "operator",
      passwordHash: await hashPassword(PASSWORD),
      active: opts.active ?? true,
    },
  });
}

function form(email: string, password: string) {
  const fd = new FormData();
  fd.set("email", email);
  fd.set("password", password);
  return fd;
}

async function login(email: string, password: string) {
  try {
    return await loginAction({ error: null }, form(email, password));
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("REDIRECT")) return "redirected";
    throw e;
  }
}

beforeEach(() => {
  jar.clear();
  resetRateLimits();
  forwardedFor = `203.0.113.${(n % 200) + 1}`;
});

describe("login and sessions", () => {
  it("issues a random cookie token and stores only its hash", async () => {
    const user = await makeUser();
    expect(await login(user.email, PASSWORD)).toBe("redirected");

    const token = jar.get("receptor_session")!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await prisma.session.findUnique({ where: { id: token } })).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: hashSessionToken(token) } })).not.toBeNull();
    expect((await getCurrentUser())?.id).toBe(user.id);
  });

  it("answers an inactive account and an unknown e-mail exactly like a wrong password", async () => {
    const inactive = await makeUser({ active: false });
    const wrong = await login((await makeUser()).email, "nope");
    expect(await login(inactive.email, PASSWORD)).toEqual(wrong);
    expect(await login("nobody@example.test", PASSWORD)).toEqual(wrong);
    expect(jar.has("receptor_session")).toBe(false);
  });

  it("locks an account after 5 failures, even for the right password", async () => {
    const user = await makeUser();
    for (let i = 0; i < 5; i++) {
      forwardedFor = `198.51.100.${i + 1}`; // spread over IPs: the per-e-mail limit must still bite
      await login(user.email, "wrong");
    }
    const locked = await login(user.email, PASSWORD);
    expect(locked).not.toBe("redirected");
    expect((locked as { error: string }).error).toMatch(/Túl sok/);
  });

  it("audits failed and successful logins", async () => {
    const user = await makeUser();
    await login(user.email, "wrong");
    await login(user.email, PASSWORD);
    const rows = await prisma.auditLog.findMany({ where: { entityId: user.id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["login_failed", "login"]);
    expect(rows[0].newValue).toBe(forwardedFor);
  });

  it("revoking a user's sessions signs them out", async () => {
    const user = await makeUser();
    await login(user.email, PASSWORD);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(1);
    await revokeUserSessions(user.id);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });
});
