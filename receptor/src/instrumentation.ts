/**
 * Next.js hívja meg egyszer, a szerver indulásakor (dev és prod módban is).
 * Itt indítjuk el az in-process job-ütemezőt (node-cron), hogy ne kelljen
 * külön worker-processzt üzemeltetni.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("@/server/jobs/scheduler");
    startScheduler();
  }
}
