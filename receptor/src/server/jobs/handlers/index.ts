import "server-only";
import type { JobType } from "@/server/jobs/queue";
import { runRecurringCostGeneration } from "./recurring-costs";
import { runExtraction } from "./extraction";
import { runInvoiceIssue, runInvoiceStatusCheck, runCampaignMonthlyInvoice } from "./invoicing";
import { runDeadlineSweep } from "./deadlines";
import { runRentAccrual } from "./rent-accrual";
import { runLandlordPaymentDrafts } from "./landlord-payments";
import { runDeviceAmortization } from "./device-amortization";
import { runScheduledExport } from "./scheduled-export";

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
  deadline_sweep: async () => {
    await runDeadlineSweep();
  },
  rent_accrual: async () => {
    await runRentAccrual();
  },
  landlord_payment_draft: async () => {
    await runLandlordPaymentDrafts();
  },
  device_amortization: async () => {
    await runDeviceAmortization();
  },
  scheduled_export: async () => {
    await runScheduledExport();
  },
};

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  jobHandlers[type] = handler;
}
