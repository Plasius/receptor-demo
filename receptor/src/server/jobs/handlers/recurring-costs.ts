import "server-only";
import { prisma } from "@/server/db/client";
import { toDateOnlyString } from "@/lib/dates";

/**
 * Az aktuális hónap első napjára generál egy-egy FinanceEntry-t minden aktív
 * RecurringCostTemplate-ből. Idempotens: a FinanceEntry [recurringSourceKey,
 * date] unique kényszere miatt ugyanarra a hónapra kétszer nem jön létre tétel
 * (upsert-tel biztosítva, hogy az újrafuttatás ne dobjon hibát).
 */
export async function runRecurringCostGeneration(): Promise<void> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const templates = await prisma.recurringCostTemplate.findMany({ where: { active: true } });

  for (const template of templates) {
    await prisma.financeEntry.upsert({
      where: {
        recurringSourceKey_date: {
          recurringSourceKey: template.id,
          date: monthStart,
        },
      },
      update: {},
      create: {
        type: "expense",
        amountMinor: template.amountMinor,
        vatRate: template.vatRate,
        date: monthStart,
        description: template.description ?? `Ismétlődő költség — ${toDateOnlyString(monthStart)}`,
        categoryId: template.categoryId,
        networkId: template.networkId,
        locationId: template.locationId,
        isRecurring: true,
        recurringSourceKey: template.id,
      },
    });
  }
}
