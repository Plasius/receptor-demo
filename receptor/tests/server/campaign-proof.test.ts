import { describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { generateOrderPdf, OrderNotAvailableError } from "@/server/orders/order-pdf";
import { createTestBooking, createTestClient, createTestLocation, createTestNetwork } from "./fixtures";

vi.mock("@/server/auth/guard", () => ({ requirePermission: async () => ({ id: null, role: "admin" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const { setProofSentAction } = await import("@/server/campaign/actions");

async function campaign(isAgency = false) {
  const network = await createTestNetwork();
  await createTestLocation(network.id, "active");
  const client = await createTestClient();
  if (isAgency) await prisma.client.update({ where: { id: client.id }, data: { isAgency: true } });
  return createTestBooking({
    networkId: network.id,
    clientId: client.id,
    slotIndex: 0,
    startDate: new Date("2026-10-20"),
    endDate: new Date("2026-11-03"),
  });
}

function form(campaignId: string, date: string, image?: File) {
  const fd = new FormData();
  fd.set("campaignId", campaignId);
  fd.set("proofSentAt", date);
  if (image) fd.set("image", image);
  return fd;
}

describe("proof of play (visszaigazoló kép)", () => {
  it("records the date and keeps an uploaded image; an empty date clears the date", async () => {
    const c = await campaign();
    const png = new File([Buffer.from(`fake png ${Date.now()}`)], "proof.png", { type: "image/png" });
    expect(await setProofSentAction(form(c.id, "2026-10-21", png))).toEqual({ ok: true });

    let row = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.proofSentAt?.toISOString().slice(0, 10)).toBe("2026-10-21");
    expect(row.proofImageMime).toBe("image/png");
    expect(row.proofImagePath).toBeTruthy();

    expect(await setProofSentAction(form(c.id, ""))).toEqual({ ok: true });
    row = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.proofSentAt).toBeNull();
    expect(row.proofImagePath).toBeTruthy(); // the image is not thrown away with the date
  });

  it("refuses a non-image upload", async () => {
    const c = await campaign();
    const pdf = new File([Buffer.from("%PDF")], "x.pdf", { type: "application/pdf" });
    const result = await setProofSentAction(form(c.id, "2026-10-21", pdf));
    expect(result.ok).toBe(false);
  });
});

describe("own Megrendelő", () => {
  it("is generated for a direct client but not for an agency", async () => {
    expect((await generateOrderPdf((await campaign(false)).id)).buffer.length).toBeGreaterThan(1000);
    await expect(generateOrderPdf((await campaign(true)).id)).rejects.toBeInstanceOf(OrderNotAvailableError);
  });
});
