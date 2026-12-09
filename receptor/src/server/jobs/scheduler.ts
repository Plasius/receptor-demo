import "server-only";
import cron from "node-cron";
import { prisma } from "@/server/db/client";
import { jobHandlers } from "@/server/jobs/handlers";
import { enqueueJob } from "@/server/jobs/queue";
import { logger } from "@/server/logger";
import { enqueueRenditionJob } from "@/server/signage/renditions";
import { purgeUptimeHistory } from "@/server/signage/uptime";
import { checkOfflineDevices, purgeAntiTheftHistory } from "@/server/signage/anti-theft";
import { purgeDeviceBoots } from "@/server/signage/boot-contact";
import { purgePlayerLogArchive } from "@/server/signage/player-log";
import { refreshAsnDatabase } from "@/server/signage/asn";
import { checkPlaybackErrors } from "@/server/signage/playback-alerts";
import { purgePlaybackChecks, runPlaybackChecks } from "@/server/signage/playback-check";
import { remindMissingCreatives } from "@/server/campaigns/creative-reminder";
import { sendMonthlyPartnerReports } from "@/server/partner/report-mail";
import { sendMonthEndLandlordPayouts } from "@/server/landlord-payments/month-end-mail";
import { syncProofPhotosToDrive } from "@/server/proof-photos/drive";
import { sweepProofExports } from "@/server/proof-photos/exports";

const MAX_BATCH = 10;

function backoffMinutes(attempts: number): number {
  // 1, 2, 4, 8, 16... perc, felső korláttal.
  return Math.min(60, 2 ** attempts);
}

const globalForScheduler = globalThis as unknown as {
  schedulerStarted?: boolean;
  schedulerLastTickAt?: Date;
};

/** Az utolsó sikeresen lefutott percenkénti job-feldolgozási ciklus időpontja — a /api/health innen olvassa ki, hogy a scheduler nem akadt-e el. */
export function getSchedulerLastTickAt(): Date | null {
  return globalForScheduler.schedulerLastTickAt ?? null;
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
      logger.error({ jobId: job.id, jobType: job.type }, "nincs kezelő ehhez a job-típushoz");
      continue;
    }

    await prisma.job.update({ where: { id: job.id }, data: { status: "running" } });

    try {
      const payload = JSON.parse(job.payloadJson) as Record<string, unknown>;
      await handler(payload);
      await prisma.job.update({ where: { id: job.id }, data: { status: "succeeded" } });
      logger.info({ jobId: job.id, jobType: job.type }, "job sikeresen lefutott");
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
      logger.warn({ jobId: job.id, jobType: job.type, attempts, failed, err: lastError }, "job futási hiba");
    }
  }

  globalForScheduler.schedulerLastTickAt = new Date();
}

async function enqueueDailyInvoiceStatusCheck(): Promise<void> {
  await enqueueJob("invoice_status_check", {});
}

/**
 * Daily, not only on the 1st: billing is in advance for the current month and
 * idempotent per campaign-month, so the 1st bills every running campaign and a
 * campaign started mid-month is billed the next morning.
 */
async function checkCampaignMonthlyInvoicing(): Promise<void> {
  await enqueueJob("campaign_monthly_invoice", {});
}

async function enqueueDailyDeadlineSweep(): Promise<void> {
  await enqueueJob("deadline_sweep", {});
}

async function checkRentAccrual(): Promise<void> {
  const today = new Date();
  if (today.getUTCDate() !== 1) return;
  await enqueueJob("rent_accrual", {});
}

async function checkLandlordPaymentDrafts(): Promise<void> {
  const today = new Date();
  if (today.getUTCDate() !== 1) return;
  await enqueueJob("landlord_payment_draft", {});
}

async function enqueuePlayLogAggregate(): Promise<void> {
  await enqueueJob("playlog_aggregate", {});
}

async function enqueueDeliveryRunRateCheck(): Promise<void> {
  await enqueueJob("delivery_runrate_check", {});
}

/** Retention purge — a hónap első napján, miután az aggregálás lefutott. */
async function checkPlayLogPurge(): Promise<void> {
  const today = new Date();
  if (today.getUTCDate() !== 1) return;
  await enqueueJob("playlog_purge", {});
}

/**
 * Elindítja az in-process ütemezőt. Idempotens: Next.js dev-módban a
 * hot-reload többször is meghívhatja a modult, de a globalThis-flag miatt
 * csak egyszer regisztrálódnak a cron feladatok.
 */
export function startScheduler(): void {
  if (globalForScheduler.schedulerStarted) return;
  globalForScheduler.schedulerStarted = true;

  cron.schedule("* * * * *", () => {
    processPendingJobs().catch((e) => logger.error({ err: e }, "job feldolgozási hiba"));
  });

  // Uptime history keeps 7 days; a small hourly delete keeps the table bounded.
  cron.schedule("17 * * * *", () => {
    purgeUptimeHistory().catch((e) => logger.error({ err: e }, "üzemidő-előzmény takarítási hiba"));
  });

  // Anti-theft: went-dark e-mails every 5 minutes; IP history / tamper log
  // retention hourly; the offline IP → provider database checked daily
  // (downloaded when missing or older than ~a month, also right at start).
  cron.schedule("*/5 * * * *", () => {
    checkOfflineDevices().catch((e) => logger.error({ err: e }, "lopásvédelem: kiesés-ellenőrzési hiba"));
  });
  cron.schedule("2-59/5 * * * *", () => {
    checkPlaybackErrors().catch((e) => logger.error({ err: e }, "hibás lejátszás ellenőrzési hiba"));
  });
  // After a power loss / freeze / internet outage: up to two screenshots, and a
  // reboot + mail + push if the picture does not move (user, 2026-11-11).
  cron.schedule("30 * * * * *", () => {
    runPlaybackChecks().catch((e) => logger.error({ err: e }, "lejátszás-ellenőrzés hiba"));
  });
  // Campaigns booked without a creative: one reminder 3 days before the start (user, 2026-11-17).
  cron.schedule("0 7 * * *", () => {
    remindMissingCreatives().catch((e) => logger.error({ err: e }, "hiányzó kreatív emlékeztető hiba"));
  });
  cron.schedule("29 3 * * *", () => {
    purgePlaybackChecks().catch((e) => logger.error({ err: e }, "lejátszás-ellenőrzés takarítási hiba"));
  });
  cron.schedule("23 * * * *", () => {
    purgeAntiTheftHistory().catch((e) => logger.error({ err: e }, "lopásvédelem: takarítási hiba"));
    purgeDeviceBoots().catch((e) => logger.error({ err: e }, "boot-contact: takarítási hiba"));
    purgePlayerLogArchive().catch((e) => logger.error({ err: e }, "naplóarchívum: takarítási hiba"));
  });
  cron.schedule("40 4 * * *", () => {
    refreshAsnDatabase().catch((e) => logger.error({ err: e }, "ASN adatbázis frissítési hiba"));
  });
  refreshAsnDatabase().catch((e) => logger.error({ err: e }, "ASN adatbázis frissítési hiba"));

  // Partners' monthly report e-mail: daily at 9:00 Budapest (8:00 UTC in
  // winter); sends last month's from the 3rd, once per login (deduped).
  cron.schedule("0 8 * * *", () => {
    sendMonthlyPartnerReports().catch((e) => logger.error({ err: e }, "havi partnerriport hiba"));
  });

  // Igazolóképek to Google Drive; the VPS copy goes a week later (proof-photos/drive.ts).
  cron.schedule("7-59/10 * * * *", () => {
    syncProofPhotosToDrive()
      .catch((e) => logger.error({ err: e }, "igazolókép Drive-szinkron hiba"))
      // Then pre-build the ZIP and deck of every campaign whose photos are complete (proof-photos/exports.ts).
      .then(() => sweepProofExports())
      .catch((e) => logger.error({ err: e }, "igazolókép-export hiba"));
  });

  cron.schedule("0 6 * * *", () => {
    enqueueDailyInvoiceStatusCheck().catch((e) => logger.error({ err: e }, "számla-státusz job hiba"));
  });

  cron.schedule("0 4 * * *", () => {
    checkCampaignMonthlyInvoicing().catch((e) => logger.error({ err: e }, "havi kampány-számlázási hiba"));
  });

  // Landlord payouts by e-mail on the last day of each month, 8:00 Budapest in winter.
  cron.schedule("0 7 * * *", () => {
    sendMonthEndLandlordPayouts().catch((e) => logger.error({ err: e }, "bérbeadói kifizetés e-mail hiba"));
  });

  cron.schedule("0 5 * * *", () => {
    enqueueDailyDeadlineSweep().catch((e) => logger.error({ err: e }, "határidő-seprés hiba"));
  });

  cron.schedule("0 3 * * *", () => {
    checkRentAccrual().catch((e) => logger.error({ err: e }, "bérleti díj elhatárolási hiba"));
  });

  cron.schedule("30 3 * * *", () => {
    checkLandlordPaymentDrafts().catch((e) => logger.error({ err: e }, "bérbeadói kifizetési vázlat hiba"));
  });

  cron.schedule("0 2 * * *", () => {
    enqueuePlayLogAggregate().catch((e) => logger.error({ err: e }, "lejátszás-aggregálási hiba"));
  });

  cron.schedule("0 7 * * *", () => {
    enqueueDeliveryRunRateCheck().catch((e) => logger.error({ err: e }, "teljesítés-vetítési hiba"));
  });

  // Hourly catch-up for per-screen renditions (uploads and device changes
  // also enqueue it right away); a no-op when nothing is missing.
  cron.schedule("15 * * * *", () => {
    enqueueRenditionJob().catch((e) => logger.error({ err: e }, "rendition job hiba"));
  });

  // 8:00 — jóval a 2:00-s aggregálás után, hogy a purge sose előzze meg azt
  // az összesítést, amitől a saját biztonsági feltétele függ.
  cron.schedule("0 8 1 * *", () => {
    checkPlayLogPurge().catch((e) => logger.error({ err: e }, "lejátszás-napló purge hiba"));
  });

  logger.info("scheduler elindítva");
}
