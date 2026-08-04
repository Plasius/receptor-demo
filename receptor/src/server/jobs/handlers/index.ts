import "server-only";
import type { JobType } from "@/server/jobs/queue";
import { runRecurringCostGeneration } from "./recurring-costs";

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

/**
 * Job-típus → kezelő leképezés. A dokumentum-kinyerés (extraction) és
 * számlázás (invoice_issue, invoice_status_check) kezelőit a megfelelő
 * modulok (server/extraction, server/invoicing) regisztrálják ide.
 */
export const jobHandlers: Partial<Record<JobType, JobHandler>> = {
  recurring_cost_generation: async () => {
    await runRecurringCostGeneration();
  },
};

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  jobHandlers[type] = handler;
}
