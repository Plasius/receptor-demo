export type ExtractedField<T> = {
  value: T;
  /** 0..1 közötti megbízhatósági érték. */
  confidence: number;
  /** Szó szerinti idézet a dokumentumból, ami alapján a mező kinyerésre került. */
  quote: string;
};

/** Kimenő szerződés/megrendelés (értékesítés) dokumentumból kinyert adatok. */
export type ExtractionResult = {
  clientName: ExtractedField<string>;
  clientTaxId: ExtractedField<string | null>;
  networkName: ExtractedField<string>;
  slotsRequested: ExtractedField<number>;
  /** ISO dátum (YYYY-MM-DD), a kampány első napja. */
  startDate: ExtractedField<string>;
  /** ISO dátum (YYYY-MM-DD), a kampány utolsó napja (inkluzív). */
  endDate: ExtractedField<string>;
  mediaName: ExtractedField<string>;
  /** Nettó díj forintban (nem fillérben). */
  netAmountMajor: ExtractedField<number>;
  vatRate: ExtractedField<number>;
  paymentDueDate: ExtractedField<string | null>;
  invoicingSchedule: ExtractedField<"once" | "monthly" | "quarterly" | "end_of_campaign">;
};

/** Bejövő költségszámla dokumentumból kinyert adatok. */
export type CostInvoiceExtractionResult = {
  vendorName: ExtractedField<string>;
  /** A számla/teljesítés dátuma, ISO formátumban (YYYY-MM-DD). */
  date: ExtractedField<string>;
  dueDate: ExtractedField<string | null>;
  /** Nettó összeg forintban (nem fillérben). */
  netAmountMajor: ExtractedField<number>;
  vatRate: ExtractedField<number>;
  description: ExtractedField<string>;
  /** Szabad szöveges javaslat a költségkategóriára (pl. "Áram", "Bérleti díj") — a jóváhagyáskor a meglévő kategóriákkal egyeztetve. */
  categoryHint: ExtractedField<string>;
  /** Szabad szöveges javaslat arra, melyik hálózathoz/helyszínhez tartozhat a költség, ha a dokumentum ezt jelzi. */
  networkHint: ExtractedField<string | null>;
};

export type ExtractionUsage = {
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
};

export interface ExtractionProvider {
  readonly name: string;
  extractSalesContract(params: { buffer: Buffer; mimeType: string }): Promise<{
    result: ExtractionResult;
    usage: ExtractionUsage;
  }>;
  extractCostInvoice(params: { buffer: Buffer; mimeType: string }): Promise<{
    result: CostInvoiceExtractionResult;
    usage: ExtractionUsage;
  }>;
}
