import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { checkLocationActivation, checkLocationClosure } from "@/server/contracts/queries";
import {
  createTestNetwork,
  createTestLocation,
  createTestLandlord,
  createTestFrameworkContract,
  createCompleteAgreement,
} from "./fixtures";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("checkLocationActivation (REQ-M1-01/M1-02)", () => {
  it("fails when the location has no agreement at all", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id);

    const result = await checkLocationActivation(location.id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.missing).toContain("egyedi szerződés");
  });

  it("fails and lists every missing mandatory field individually", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id);
    const landlord = await createTestLandlord();
    const contract = await createTestFrameworkContract({ landlordId: landlord.id, startDate: d("2024-01-01") });

    // Csak a bérleti díjat és a validFrom-ot töltjük ki, a többi kötelező mezőt nem.
    await prisma.locationAgreement.create({
      data: {
        locationId: location.id,
        frameworkContractId: contract.id,
        rentMinor: 100000,
        validFrom: d("2024-01-01"),
      },
    });

    const result = await checkLocationActivation(location.id);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing).toEqual(
        expect.arrayContaining([
          "fizetési mód",
          "elhelyezési részletek",
          "átadási feltételek",
          "bérbeadói karbantartási kötelezettség",
          "aláírt szerződés PDF",
        ]),
      );
      expect(result.missing).not.toContain("bérleti díj");
    }
  });

  it("passes when every mandatory field and the signed PDF are present", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id);
    const landlord = await createTestLandlord();
    const contract = await createTestFrameworkContract({ landlordId: landlord.id, startDate: d("2024-01-01") });
    await createCompleteAgreement({ locationId: location.id, frameworkContractId: contract.id, validFrom: d("2024-01-01") });

    const result = await checkLocationActivation(location.id);
    expect(result).toEqual({ ok: true });
  });

  it("only considers the CURRENT agreement (validTo in the past is ignored)", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id);
    const landlord = await createTestLandlord();
    const contract = await createTestFrameworkContract({ landlordId: landlord.id, startDate: d("2020-01-01") });
    // Lejárt, teljes szerződés — nem szabad érvényesnek számítania.
    await createCompleteAgreement({
      locationId: location.id,
      frameworkContractId: contract.id,
      validFrom: d("2020-01-01"),
      validTo: d("2021-01-01"),
    });

    const result = await checkLocationActivation(location.id);
    expect(result.ok).toBe(false);
  });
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
