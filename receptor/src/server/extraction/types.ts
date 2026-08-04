export type ExtractedField<T> = {
  value: T;
  /** 0..1 közötti megbízhatósági érték. */
  confidence: number;
  /** Szó szerinti idézet a dokumentumból, ami alapján a mező kinyerésre került. */
  quote: string;
};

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

export type ExtractionUsage = {
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
};

export interface ExtractionProvider {
  readonly name: string;
  extract(params: { buffer: Buffer; mimeType: string }): Promise<{
    result: ExtractionResult;
    usage: ExtractionUsage;
  }>;
}
