import "server-only";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";
import { computeMonthlyAmortizationMinor } from "@/server/finance/capex";
import { upsertCashFlowLineItem, setCashFlowCell } from "@/server/cashflow/queries";

/**
 * Havi écsökkenés (D&A) minden DeviceCapex tételre, amíg annak élettartama
 * tart. NEM cash-tétel — a tényleges kiadás a vásárláskor történt; ez csak
 * utólag terheli az EBIT-et (REQ-M2-02). Hálózatonként EGY "Écsökkenés" sor
 * gyűjti össze az adott hálózat összes eszközének écsökkenését — minden
 * futás a teljes összeget újraszámolja és felülírja, idempotens.
 */
export async function runDeviceAmortization(): Promise<void> {
  const now = new Date();
  const { start: monthStart } = monthRange(now.getUTCFullYear(), now.getUTCMonth());

  const capexList = await prisma.deviceCapex.findMany({
    include: { device: { include: { location: true } } },
  });

  const totalsByNetwork = new Map<string, number>();
  for (const capex of capexList) {
    const amountMinor = computeMonthlyAmortizationMinor(capex, monthStart);
    if (amountMinor === null) continue;
    const networkId = capex.device.location.networkId;
    totalsByNetwork.set(networkId, (totalsByNetwork.get(networkId) ?? 0) + amountMinor);
  }

  for (const [networkId, amountMinor] of totalsByNetwork) {
    const lineItem = await upsertCashFlowLineItem("Écsökkenés (amortizáció)", "expense", "operating", networkId);
    await setCashFlowCell(lineItem.id, monthStart, amountMinor);
  }
}
