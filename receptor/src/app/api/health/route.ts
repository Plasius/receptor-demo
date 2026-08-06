import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { getSchedulerLastTickAt } from "@/server/jobs/scheduler";

/**
 * Egyszerű, hitelesítés nélküli health-check systemd/külső monitorozáshoz
 * (pl. `curl -f http://localhost:3000/api/health`). Nem csak azt jelzi,
 * hogy a Node-folyamat fut — a `Restart=on-failure` systemd-szabály úgyis
 * csak kilépéskor sülne el —, hanem hogy az adatbázis elérhető ÉS az
 * in-process job-ütemező ténylegesen dolgozik (nem akadt-e el a
 * percenkénti ciklusa).
 */
export async function GET() {
  const checks: Record<string, boolean> = {};
  const details: Record<string, string> = {};

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = true;
  } catch (e) {
    checks.database = false;
    details.database = e instanceof Error ? e.message : String(e);
  }

  const lastTick = getSchedulerLastTickAt();
  const tickAgeMs = lastTick ? Date.now() - lastTick.getTime() : null;
  // A ciklus percenként fut; 3 percnél régebbi (vagy soha nem futott) tick
  // elakadt/nem induló ütemezőt jelez.
  checks.scheduler = tickAgeMs !== null && tickAgeMs < 3 * 60_000;
  details.schedulerLastTickAt = lastTick ? lastTick.toISOString() : "soha";

  const healthy = Object.values(checks).every(Boolean);

  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", checks, details, timestamp: new Date().toISOString() },
    { status: healthy ? 200 : 503 },
  );
}
