import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { generateOrderPdf, OrderNotAvailableError } from "@/server/orders/order-pdf";
import { createTestBooking, createTestClient, createTestLocation, createTestNetwork } from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("generateOrderPdf (megrendelő)", () => {
  it("renders a PDF for a campaign, named after it", async () => {
    const network = await createTestNetwork();
    await createTestLocation(network.id);
    const client = await createTestClient();
    const campaign = await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      mediaName: "Őszi akció",
      startDate: new Date("2026-10-01T00:00:00Z"),
      endDate: new Date("2026-11-01T00:00:00Z"),
      priceMinor: 24000000,
    });

    const pdf = await generateOrderPdf(campaign.id);
    expect(pdf.buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.filename).toBe("Megrendelő — Őszi akció.pdf");
    expect(pdf.asciiFilename).toBe(`megrendelo-${campaign.id}.pdf`);
  });

  it("refuses an unknown campaign", async () => {
    await expect(generateOrderPdf("does-not-exist")).rejects.toBeInstanceOf(OrderNotAvailableError);
  });
});

describe("generateCreativeSpecPdf (anyagleadási specifikáció)", () => {
  it("renders a one-page PDF", async () => {
    const { generateCreativeSpecPdf } = await import("@/server/orders/creative-spec-pdf");
    const pdf = await generateCreativeSpecPdf();
    expect(pdf.buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.buffer.toString("latin1").match(/\/Type \/Page[^s]/g)).toHaveLength(1);
  });
});
