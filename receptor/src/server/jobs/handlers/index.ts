import "server-only";
import type { JobType } from "@/server/jobs/queue";
import { runDeadlineSweep } from "./deadlines";
import { runPlayLogAggregate } from "./playlog-aggregate";
import { runDeliveryRunRateCheck } from "./delivery-runrate";
import { runPlayLogPurge } from "./playlog-purge";
import { ensureRenditions } from "@/server/signage/renditions";

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

/** Job-típus → kezelő leképezés. */
export const jobHandlers: Partial<Record<JobType, JobHandler>> = {
  deadline_sweep: async () => {
    await runDeadlineSweep();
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
