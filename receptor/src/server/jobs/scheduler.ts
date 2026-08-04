import "server-only";
import cron from "node-cron";
import { prisma } from "@/server/db/client";
import { jobHandlers } from "@/server/jobs/handlers";
import { enqueueJob } from "@/server/jobs/queue";

const MAX_BATCH = 10;

function backoffMinutes(attempts: number): number {
  // 1, 2, 4, 8, 16... perc, felső korláttal.
  return Math.min(60, 2 ** attempts);
}

async function processPendingJobs(): Promise<void> {
  const dueJobs = await prisma.job.findMany({
    where: { status: "pending", runAt: { lte: new Date() } },
    orderBy: { runAt: "asc" },
    take: MAX_BATCH,
  });

  // Szekvenciálisan dolgozzuk fel: a better-sqlite3 driver szinkron, egyetlen
  // kapcsolatot használ, párhuzamos futtatás csak lockolási hibákat okozna.
  for (const job of dueJobs) {
    const handler = jobHandlers[job.type as keyof typeof jobHandlers];
    if (!handler) {
      await prisma.job.update({
        where: { id: job.id },
        data: { status: "failed", lastError: `Nincs kezelő ehhez a job-típushoz: ${job.type}` },
      });
      continue;
    }

    await prisma.job.update({ where: { id: job.id }, data: { status: "running" } });

    try {
      const payload = JSON.parse(job.payloadJson) as Record<string, unknown>;
      await handler(payload);
      await prisma.job.update({ where: { id: job.id }, data: { status: "succeeded" } });
    } catch (e) {
      const attempts = job.attempts + 1;
      const lastError = e instanceof Error ? e.message : String(e);
      const failed = attempts >= job.maxAttempts;
      await prisma.job.update({
        where: { id: job.id },
        data: {
          attempts,
          lastError,
          status: failed ? "failed" : "pending",
          runAt: failed ? job.runAt : new Date(Date.now() + backoffMinutes(attempts) * 60_000),
        },
      });
    }
  }
}

async function checkRecurringCosts(): Promise<void> {
  const today = new Date();
  if (today.getUTCDate() !== 1) return;
  await enqueueJob("recurring_cost_generation", {});
}

async function enqueueDailyInvoiceStatusCheck(): Promise<void> {
  await enqueueJob("invoice_status_check", {});
}

async function checkCampaignMonthlyInvoicing(): Promise<void> {
  const today = new Date();
  if (today.getUTCDate() !== 1) return;
  await enqueueJob("campaign_monthly_invoice", {});
}

const globalForScheduler = globalThis as unknown as { schedulerStarted?: boolean };

/**
 * Elindítja az in-process ütemezőt. Idempotens: Next.js dev-módban a
 * hot-reload többször is meghívhatja a modult, de a globalThis-flag miatt
 * csak egyszer regisztrálódnak a cron feladatok.
 */
export function startScheduler(): void {
  if (globalForScheduler.schedulerStarted) return;
  globalForScheduler.schedulerStarted = true;

  cron.schedule("* * * * *", () => {
    processPendingJobs().catch((e) => console.error("[scheduler] job feldolgozási hiba:", e));
  });

  cron.schedule("0 3 * * *", () => {
    checkRecurringCosts().catch((e) => console.error("[scheduler] ismétlődő költség ellenőrzési hiba:", e));
  });

  cron.schedule("0 6 * * *", () => {
    enqueueDailyInvoiceStatusCheck().catch((e) => console.error("[scheduler] számla-státusz job hiba:", e));
  });

  cron.schedule("0 4 * * *", () => {
    checkCampaignMonthlyInvoicing().catch((e) => console.error("[scheduler] havi kampány-számlázási hiba:", e));
  });

  console.log("[scheduler] elindítva.");
}
