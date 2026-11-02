import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";

// A fake push service: records deliveries; one endpoint is "gone" (410).
const delivered: string[] = [];
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }) => {
      if (sub.endpoint.includes("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      delivered.push(sub.endpoint);
    },
  },
}));

const { pushEnabled, sendPush } = await import("@/server/push/send");

let n = 0;
async function userWithSub(endpointTag: string, extra: { partnerId?: string; active?: boolean; role?: string } = {}) {
  const u = await prisma.user.create({
    data: { email: `push-${Date.now()}-${++n}@x.hu`, name: "Push", role: "admin", passwordHash: "x", ...extra },
  });
  await prisma.pushSubscription.create({
    data: { userId: u.id, endpoint: `https://push.example/${endpointTag}-${n}`, p256dh: "k", auth: "a" },
  });
  return u;
}

beforeEach(() => {
  delivered.length = 0;
  process.env.VAPID_PUBLIC_KEY = "pub";
  process.env.VAPID_PRIVATE_KEY = "priv";
  delete process.env.RECEPTOR_ENV;
});
afterEach(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.RECEPTOR_ENV;
});

describe("push notifications", () => {
  it("never sends from staging, even with keys (its database is a copy of production)", async () => {
    process.env.RECEPTOR_ENV = "staging";
    expect(pushEnabled()).toBe(false);
    await userWithSub("staging");
    expect(await sendPush({ title: "t", body: "b" })).toBe(0);
    expect(delivered).toEqual([]);
  });

  it("delivers to active CMS logins and drops subscriptions the push service says are gone", async () => {
    const ok = await userWithSub("ok");
    const gone = await userWithSub("gone");
    const inactive = await userWithSub("inactive", { active: false });
    await sendPush({ title: "t", body: "b" });
    expect(delivered.some((e) => e.includes("/ok-"))).toBe(true);
    expect(delivered.some((e) => e.includes("/inactive-"))).toBe(false);
    expect(await prisma.pushSubscription.count({ where: { userId: gone.id } })).toBe(0);
    expect(await prisma.pushSubscription.count({ where: { userId: ok.id } })).toBe(1);
    expect(await prisma.pushSubscription.count({ where: { userId: inactive.id } })).toBe(1);
  });

  it("never sends fleet alerts to the field staff (their phone is for igazolókép only)", async () => {
    await userWithSub("owner", { role: "fieldstaff" });
    await userWithSub("admin2");
    await sendPush({ title: "t", body: "b" });
    expect(delivered.some((e) => e.includes("/owner-"))).toBe(false);
    expect(delivered.some((e) => e.includes("/admin2-"))).toBe(true);
  });

  it("can target specific users (the test button reaches only the caller)", async () => {
    const me = await userWithSub("me");
    await userWithSub("other");
    await sendPush({ title: "t", body: "b" }, [me.id]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toContain("/me-");
  });
});
