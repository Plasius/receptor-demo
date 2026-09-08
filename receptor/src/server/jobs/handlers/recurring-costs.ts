import "server-only";
import { prisma } from "@/server/db/client";
import { upsertCashFlowLineItem, setCashFlowCell } from "@/server/cashflow/queries";

/**
 * Az aktuális hónap első napjára generálja minden aktív
 * RecurringCostTemplate összegét a cashflow-táblában. A sor a sablon
 * kategórianeve + hálózata alapján azonosított CashFlowLineItem — ha több
 * sablon ugyanarra a (kategória, hálózat) párra fut, összegződnek egy
 * cellába. Minden futás a teljes összeget újraszámolja és felülírja (nem
 * növekményes), így idempotens.
 */
export async function runRecurringCostGeneration(): Promise<void> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const templates = await prisma.recurringCostTemplate.findMany({ where: { active: true }, include: { category: true } });

  const totalsByLineItem = new Map<string, number>(); // key: `${categoryName}:${networkId}`
  for (const template of templates) {
    const key = `${template.category.name}:${template.networkId}`;
    totalsByLineItem.set(key, (totalsByLineItem.get(key) ?? 0) + template.amountMinor);
  }

  const seen = new Set<string>();
  for (const template of templates) {
    const key = `${template.category.name}:${template.networkId}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const lineItem = await upsertCashFlowLineItem(template.category.name, "expense", "operating", template.networkId);
    await setCashFlowCell(lineItem.id, monthStart, totalsByLineItem.get(key)!);
  }
}
