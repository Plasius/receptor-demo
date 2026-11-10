import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";

type Sent = { to: string[]; subject: string; text: string; replyTo?: string };
const mails: Sent[] = [];
let mailOk = true;
vi.mock("@/server/mail/send", () => ({
  mailEnabled: () => true,
  sendMail: async (m: Sent) => {
    if (!mailOk) return false;
    mails.push(m);
    return true;
  },
}));

const { handleOfferRequest, resetOfferRateLimit, DEFAULT_OFFER_RECIPIENT } = await import("@/server/offer-request/send");
const { POST, OPTIONS } = await import("@/app/api/public/offer-request/route");

const valid = {
  ceg: "Példa Kft.",
  nev: "Teszt Elek",
  email: "elek@pelda.hu",
  telefon: "+36 30 123 4567",
  helyszin: "Kiválasztott kerületek",
  keruletek: "I., VII.",
  kezdes: "2026-12-01",
  idotartam: "1 hónap",
  megjegyzes: "Karácsonyi kampány.\nKét sor.",
  oldal: "/blog/",
  weboldal: "",
  kitoltesMs: 20_000,
};

beforeEach(async () => {
  mails.length = 0;
  mailOk = true;
  resetOfferRateLimit();
  await prisma.setting.deleteMany({ where: { key: "offerRequest.recipients" } });
});

describe("offer request from the website", () => {
  it("mails sales@ by default, with the visitor as Reply-To", async () => {
    expect(await handleOfferRequest(valid, "1.1.1.1")).toEqual({ ok: true });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toEqual([DEFAULT_OFFER_RECIPIENT]);
    expect(mails[0].replyTo).toBe("elek@pelda.hu");
    expect(mails[0].subject).toBe("Ajánlatkérés – Példa Kft.");
    expect(mails[0].text).toContain("Kiválasztott kerületek: I., VII.");
    expect(mails[0].text).toContain("Karácsonyi kampány.\nKét sor.");
  });

  it("goes to the configured recipients instead", async () => {
    await prisma.setting.create({ data: { key: "offerRequest.recipients", value: "operator@example.com" } });
    await handleOfferRequest(valid, "1.1.1.2");
    expect(mails[0].to).toEqual(["operator@example.com"]);
  });

  it("refuses missing fields and a bad e-mail", async () => {
    expect((await handleOfferRequest({ ...valid, ceg: " " }, "1.1.1.3")).ok).toBe(false);
    expect((await handleOfferRequest({ ...valid, email: "nem-email" }, "1.1.1.3")).ok).toBe(false);
    expect(mails).toHaveLength(0);
  });

  it("sends nothing for the honeypot or a too-fast submit, but answers ok", async () => {
    expect(await handleOfferRequest({ ...valid, weboldal: "http://spam" }, "1.1.1.4")).toEqual({ ok: true });
    expect(await handleOfferRequest({ ...valid, kitoltesMs: 500 }, "1.1.1.4")).toEqual({ ok: true });
    expect(mails).toHaveLength(0);
  });

  it("caps one IP at 5 an hour", async () => {
    for (let i = 0; i < 5; i++) expect((await handleOfferRequest(valid, "2.2.2.2")).ok).toBe(true);
    expect(await handleOfferRequest(valid, "2.2.2.2")).toMatchObject({ ok: false, status: 429 });
    expect((await handleOfferRequest(valid, "3.3.3.3")).ok).toBe(true);
  });

  it("keeps header lines on one line (no injected lines)", async () => {
    await handleOfferRequest({ ...valid, ceg: "Rossz\r\nBcc: x@y.hu" }, "4.4.4.4");
    expect(mails[0].subject).not.toMatch(/[\r\n]/);
  });

  it("tells the visitor when the mail did not go out", async () => {
    mailOk = false;
    expect(await handleOfferRequest(valid, "5.5.5.5")).toMatchObject({ ok: false, status: 502 });
  });
});

describe("POST /api/public/offer-request", () => {
  const req = (origin: string | null, body: unknown) =>
    new Request("https://receptor.example.com/api/public/offer-request", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "9.9.9.9", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  it("answers CORS for example.com only", async () => {
    const ok = await POST(req("https://example.com", valid));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://example.com");
    const pre = await OPTIONS(new Request("https://x/", { method: "OPTIONS", headers: { Origin: "https://www.example.com" } }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe("https://www.example.com");
    const evil = await POST(req("https://evil.example", valid));
    expect(evil.status).toBe(403);
    expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
