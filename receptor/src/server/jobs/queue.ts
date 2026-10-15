import "server-only";
import { prisma } from "@/server/db/client";

export type JobType =
  | "recurring_cost_generation"
  | "extraction"
  | "invoice_issue"
  | "invoice_status_check"
  | "campaign_monthly_invoice"
  | "deadline_sweep"
  | "rent_accrual"
  | "landlord_payment_draft"
  | "device_amortization"
  | "scheduled_export"
  | "playlog_aggregate"
  | "delivery_runrate_check"
  | "playlog_purge"
  | "media_renditions";

/** Job hozzáadása a sorhoz. `runAt` alapból azonnal esedékes. */
export async function enqueueJob(
  type: JobType,
  payload: Record<string, unknown>,
  runAt: Date = new Date(),
): Promise<string> {
  const job = await prisma.job.create({
    data: { type, payloadJson: JSON.stringify(payload), runAt },
  });
  return job.id;
}
