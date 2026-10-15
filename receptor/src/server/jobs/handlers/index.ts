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
import { runPlayLogAggregate } from "./playlog-aggregate";
import { runDeliveryRunRateCheck } from "./delivery-runrate";
import { runPlayLogPurge } from "./playlog-purge";
import { ensureRenditions } from "@/server/signage/renditions";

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
  playlog_aggregate: async () => {
    await runPlayLogAggregate();
  },
  delivery_runrate_check: async () => {
    await runDeliveryRunRateCheck();
  },
  playlog_purge: async () => {
    await runPlayLogPurge();
  },
  media_renditions: async (payload) => {
    const { failed } = await ensureRenditions(typeof payload.mediaAssetId === "string" ? payload.mediaAssetId : undefined);
    if (failed > 0) throw new Error(`${failed} rendition(s) failed`);
  },
};

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  jobHandlers[type] = handler;
}
