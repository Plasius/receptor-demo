import "server-only";
import type { JobType } from "@/server/jobs/queue";
import { runRecurringCostGeneration } from "./recurring-costs";
import { runExtraction } from "./extraction";
import { runInvoiceIssue, runInvoiceStatusCheck, runCampaignMonthlyInvoice } from "./invoicing";

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

/** Job-típus → kezelő leképezés. */
export const jobHandlers: Partial<Record<JobType, JobHandler>> = {
  recurring_cost_generation: async () => {
    await runRecurringCostGeneration();
  },
  extraction: runExtraction,
  invoice_issue: runInvoiceIssue,
  invoice_status_check: async () => {
    await runInvoiceStatusCheck();
  },
  campaign_monthly_invoice: async () => {
    await runCampaignMonthlyInvoice();
  },
};

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  jobHandlers[type] = handler;
}
