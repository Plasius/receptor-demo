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

describe("runDeviceAmortization (REQ-M2-02)", () => {
  it("creates a monthly amortization FinanceEntry for a device with an active CAPEX record", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    const capex = await prisma.deviceCapex.create({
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

    const entries = await prisma.financeEntry.findMany({
      where: { recurringSourceKey: `device-capex:${capex.id}`, date: monthStart },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].amountMinor).toBe(Math.round(1_200_000_00 / 12));
    expect(entries[0].networkId).toBe(network.id);
    expect(entries[0].locationId).toBe(location.id);
  });

  it("is idempotent: re-running does not duplicate the entry", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    const capex = await prisma.deviceCapex.create({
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

    const entries = await prisma.financeEntry.findMany({
      where: { recurringSourceKey: `device-capex:${capex.id}` },
    });
    expect(entries).toHaveLength(1);
  });

  it("does not create an entry once the useful life has fully elapsed", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "active");
    const deviceType = await createTestDeviceType();
    const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
    const capex = await prisma.deviceCapex.create({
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

    const entries = await prisma.financeEntry.findMany({
      where: { recurringSourceKey: `device-capex:${capex.id}` },
    });
    expect(entries).toHaveLength(0);
  });
});
