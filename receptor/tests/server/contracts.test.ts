import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { checkLocationClosure } from "@/server/contracts/queries";
import { createTestNetwork, createTestLocation } from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("checkLocationClosure (REQ-M1-07)", () => {
  it("fails when no alternative-site claim has been opened or waived", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");

    const result = await checkLocationClosure(location.id);
    expect(result.ok).toBe(false);
  });

  it("passes once a claim is opened", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    await prisma.location.update({ where: { id: location.id }, data: { alternativeSiteClaimStatus: "opened" } });

    const result = await checkLocationClosure(location.id);
    expect(result).toEqual({ ok: true });
  });

  it("passes once a claim is explicitly waived", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    await prisma.location.update({ where: { id: location.id }, data: { alternativeSiteClaimStatus: "waived" } });

    const result = await checkLocationClosure(location.id);
    expect(result).toEqual({ ok: true });
  });
});
