import "server-only";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";
import { saveFile } from "@/server/storage/adapter";
import { getDataQualityReport } from "@/server/compliance/queries";
import { logger } from "@/server/logger";

/**
 * REQ-M12-09: "reporting layer with scheduled exports for management, the
 * accountant and counsel." Nincs e-mail-küldési képesség a rendszerben (és
 * nem is lesz — user döntés) — ezért ez a job egy generált JSON fájlt ír a
 * lemezre (storage/exports/), amit a vezetés/könyvelő/jogász utólag
 * összegyűjt, nem push-olt jelentés. A "logged" elvárást a job-futtató saját
 * Job-státusz nyilvántartása és a pino-napló adja — nincs szükség külön
 * export-naplózó táblára ugyanahhoz az információhoz.
 */
export async function runScheduledExport(): Promise<void> {
  const now = new Date();
  const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const { start: monthStart, end: monthEnd } = monthRange(prevMonthDate.getUTCFullYear(), prevMonthDate.getUTCMonth());

  const [entries, dataQuality] = await Promise.all([
    prisma.financeEntry.findMany({
      where: { date: { gte: monthStart, lt: monthEnd } },
      include: { category: true, network: true, location: true, client: true },
      orderBy: { date: "asc" },
    }),
    getDataQualityReport(),
  ]);

  const payload = {
    generatedAt: now.toISOString(),
    period: monthStart.toISOString().slice(0, 7),
    financeEntries: entries.map((e) => ({
      date: e.date.toISOString().slice(0, 10),
      type: e.type,
      amountMinor: e.amountMinor,
      category: e.category?.name ?? null,
      network: e.network?.name ?? null,
      location: e.location?.name ?? null,
      client: e.client?.name ?? null,
      description: e.description,
    })),
    dataQualityExceptions: dataQuality,
  };

  const buffer = Buffer.from(JSON.stringify(payload, null, 2), "utf-8");
  const { storagePath } = await saveFile("exports", buffer, `export-${payload.period}.json`);
  logger.info({ storagePath, period: payload.period, entryCount: entries.length }, "ütemezett export elkészült");
}
