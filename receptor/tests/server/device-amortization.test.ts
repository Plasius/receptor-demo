import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { runDeviceAmortization } from "@/server/jobs/handlers/device-amortization";
import { monthRange } from "@/lib/dates";
import { createTestNetwork, createTestLocation, createTestDeviceType, createTestDevice } from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

const now = new Date();
const { start: monthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

async function getAmortizationCell(networkId: string) {
  const lineItem = await prisma.cashFlowLineItem.findFirst({ where: { name: "Écsökkenés (amortizáció)", networkId } });
  if (!lineItem) return null;
  return prisma.cashFlowEntry.findUnique({ where: { lineItemId_month: { lineItemId: lineItem.id, month: monthStart } } });
}

describe("runDeviceAmortization (REQ-M2-02)", () => {
  it("creates a monthly amortization entry for a device with an active CAPEX record", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    await prisma.deviceCapex.create({
      data: {
        deviceId: device.id,
        purchaseMinor: 1_200_000_00,
        installationMinor: 0,
        cablingMinor: 0,
        ancillaryMinor: 0,
        usefulLifeMonths: 12,
        // 6 hónappal a jelenlegi hónap eleje előtt — a 12 hónapos élettartamon belül.
        purchaseDate: monthRange(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 6).start,
      },
    });

    await runDeviceAmortization();

    const cell = await getAmortizationCell(network.id);
    expect(cell).not.toBeNull();
    expect(cell!.amountMinor).toBe(Math.round(1_200_000_00 / 12));
  });

  it("is idempotent: re-running does not duplicate the entry", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    await prisma.deviceCapex.create({
      data: {
        deviceId: device.id,
        purchaseMinor: 600_000_00,
        installationMinor: 0,
        cablingMinor: 0,
        ancillaryMinor: 0,
        usefulLifeMonths: 24,
        purchaseDate: new Date(monthStart.getTime() - 30 * 86_400_000),
      },
    });

    await runDeviceAmortization();
    await runDeviceAmortization();

    const cell = await getAmortizationCell(network.id);
    expect(cell).not.toBeNull();
    expect(cell!.amountMinor).toBe(Math.round(600_000_00 / 24));
  });

  it("does not create an entry once the useful life has fully elapsed", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    await prisma.deviceCapex.create({
      data: {
        deviceId: device.id,
        purchaseMinor: 300_000_00,
        installationMinor: 0,
        cablingMinor: 0,
        ancillaryMinor: 0,
        usefulLifeMonths: 6,
        purchaseDate: new Date(monthStart.getTime() - 400 * 86_400_000), // jóval a 6 hónapon túl
      },
    });

    await runDeviceAmortization();

    const cell = await getAmortizationCell(network.id);
    expect(cell).toBeNull();
  });
});
