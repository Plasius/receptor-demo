import "server-only";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";
import { computeMonthlyAmortizationMinor } from "@/server/finance/capex";

/**
 * Havi écsökkenés (D&A) FinanceEntry minden DeviceCapex tételre, amíg annak
 * élettartama tart. NEM cash-tétel — a tényleges kiadás a vásárláskor
 * történt; ez csak utólag terheli az EBIT-et (REQ-M2-02), ezért a
 * cashflow-előrejelzés (src/server/finance/cashflow.ts) explicit kizárja.
 * Idempotens ugyanazzal a mintával mint a többi havi job: FinanceEntry
 * [recurringSourceKey, date] unique kényszer.
 */
export async function runDeviceAmortization(): Promise<void> {
  const now = new Date();
  const { start: monthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const category = await prisma.costCategory.upsert({
    where: { name: "Écsökkenés (amortizáció)" },
    update: {},
    create: { name: "Écsökkenés (amortizáció)" },
  });

  const capexList = await prisma.deviceCapex.findMany({
    include: { device: { include: { location: true } } },
  });

  for (const capex of capexList) {
    const amountMinor = computeMonthlyAmortizationMinor(capex, monthStart);
    if (amountMinor === null) continue;

    const recurringSourceKey = `device-capex:${capex.id}`;
    await prisma.financeEntry.upsert({
      where: { recurringSourceKey_date: { recurringSourceKey, date: monthStart } },
      update: {},
      create: {
        type: "expense",
        amountMinor,
        vatRate: 0,
        date: monthStart,
        description: `Écsökkenés — ${capex.device.assetId}`,
        categoryId: category.id,
        networkId: capex.device.location.networkId,
        locationId: capex.device.locationId,
        isRecurring: true,
        recurringSourceKey,
      },
    });
  }
}
