import "server-only";
import type { CostInvoiceExtractionResult, ExtractionProvider, ExtractionResult } from "./types";

/**
 * Hitelesítő adatok nélkül végigfuttatja a teljes folyamatot: egy ésszerű,
 * de nyilvánvalóan mock (alacsony megbízhatóságú) eredményt ad vissza, hogy
 * a jóváhagyási képernyő és a tranzakciós véglegesítés fejlesztés közben
 * Gemini API-kulcs nélkül is tesztelhető legyen.
 */
export class MockExtractionProvider implements ExtractionProvider {
  readonly name = "mock";

  async extractSalesContract(): Promise<{ result: ExtractionResult; usage: Record<string, never> }> {
    const today = new Date();
    const start = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
    const end = new Date(today.getTime() + 37 * 24 * 60 * 60 * 1000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);

    const field = <T,>(value: T): { value: T; confidence: number; quote: string } => ({
      value,
      confidence: 0.5,
      quote: "(mock — nincs valódi dokumentum-elemzés)",
    });

    const result: ExtractionResult = {
      clientName: field("Ismeretlen Ügyfél Kft."),
      clientTaxId: field(null),
      networkName: field("Demobox"),
      slotsRequested: field(1),
      startDate: field(iso(start)),
      endDate: field(iso(end)),
      mediaName: field("mock_kampany.mp4"),
      netAmountMajor: field(100_000),
      vatRate: field(27),
      paymentDueDate: field(null),
      invoicingSchedule: field("once"),
    };

    return { result, usage: {} };
  }

  async extractCostInvoice(): Promise<{ result: CostInvoiceExtractionResult; usage: Record<string, never> }> {
    const today = new Date();
    const dueDate = new Date(today.getTime() + 15 * 24 * 60 * 60 * 1000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);

    const field = <T,>(value: T): { value: T; confidence: number; quote: string } => ({
      value,
      confidence: 0.5,
      quote: "(mock — nincs valódi dokumentum-elemzés)",
    });

    const result: CostInvoiceExtractionResult = {
      vendorName: field("Ismeretlen Szállító Kft."),
      date: field(iso(today)),
      dueDate: field(iso(dueDate)),
      netAmountMajor: field(50_000),
      vatRate: field(27),
      description: field("mock költségszámla"),
      categoryHint: field("Üzemeltetés"),
      networkHint: field(null),
    };

    return { result, usage: {} };
  }
}
