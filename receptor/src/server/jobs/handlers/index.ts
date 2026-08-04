import "server-only";
import type { JobType } from "@/server/jobs/queue";
import { runRecurringCostGeneration } from "./recurring-costs";
import { runExtraction } from "./extraction";

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

/**
 * Job-típus → kezelő leképezés. A számlázás (invoice_issue,
 * invoice_status_check) kezelőit a server/invoicing modul regisztrálja ide.
 */
export const jobHandlers: Partial<Record<JobType, JobHandler>> = {
  recurring_cost_generation: async () => {
    await runRecurringCostGeneration();
  },
  extraction: runExtraction,
};

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  jobHandlers[type] = handler;
}
