import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { InfoScreen } from "@/components/info-screen";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { INFO_MEDIA_TYPE, INFO_PANEL_LABELS } from "@/server/info/config";
import { readInfoConfig } from "@/server/info/store";
import { buildInfoFeed } from "@/server/info/feed";

/**
 * Operator preview of an info screen with today's live data, as a chosen
 * screen would show it. Also the visual reference for the player build: the
 * raw feed below is exactly what GET /api/player/info returns for that screen.
 */
export default async function InfoScreenPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("manageMasterData");
  const { id } = await params;
  const sp = await searchParams;

  const asset = await prisma.mediaAsset.findUnique({ where: { id } });
  if (!asset || asset.mediaType !== INFO_MEDIA_TYPE) notFound();

  const locations = await prisma.location.findMany({
    where: { status: { not: "closed" } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, latitude: true, longitude: true, devices: { select: { assetId: true }, take: 1 } },
  });
  const location =
    locations.find((l) => l.id === sp.location) ?? locations.find((l) => l.latitude !== null) ?? locations[0];

  const config = await readInfoConfig(asset);
  const now = new Date();
  const feed = await buildInfoFeed(location ?? { latitude: null, longitude: null }, now);
  const qrSvg = config.qr ? await QRCode.toString(config.qr.url, { type: "svg", margin: 0 }) : null;

  const missing = [
    config.panels.includes("weather") && !feed.weather && "időjárás",
    config.panels.includes("airQuality") && !feed.airQuality && "levegőminőség",
  ].filter(Boolean);

  return (
    <div className="space-y-6">
      <PageHeader
        title={asset.filename}
        description="Az infó képernyő előnézete mai élő adatokkal, ahogy a kiválasztott képernyőn megjelenne."
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
        <div className="mx-auto w-full max-w-[26rem] overflow-hidden rounded-lg border shadow-sm">
          <InfoScreen config={config} feed={feed} now={now} qrSvg={qrSvg} />
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Képernyő</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5">
              {locations.map((l) => (
                <Link
                  key={l.id}
                  href={`/mediatar/info/${asset.id}?location=${encodeURIComponent(l.id)}`}
                  className={`rounded-md border px-2 py-1 text-xs ${l.id === location?.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                >
                  {l.devices[0]?.assetId ?? l.name}
                  {l.latitude === null ? " (nincs koordináta)" : ""}
                </Link>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Beállítás</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p>Panelek: {config.panels.map((p) => INFO_PANEL_LABELS[p]).join(", ")}</p>
              {config.qr && (
                <p>
                  QR: {config.qr.label} → <span className="break-all font-mono text-xs">{config.qr.url}</span>
                </p>
              )}
              {config.panels.includes("transitAlerts") && !feed.transitAlerts && (
                <p className="text-muted-foreground">
                  BKK: most nincs forgalmi zavar a képernyő közelében (vagy nincs API-kulcs / koordináta), ezért a panel
                  nem látszik.
                </p>
              )}
              {missing.length > 0 && (
                <p className="text-destructive">
                  Nem jelenik meg: {missing.join(", ")} — nincs API-kulcs a Beállításokban, a szolgáltató nem elérhető,
                  vagy a képernyőnek nincs koordinátája.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                A tartalom (pl. a QR-link) módosításához hozzon létre új infó képernyőt — a kreatívok tartalom szerint
                azonosítottak, így a lejátszók biztosan az új változatot töltik le.
              </p>
            </CardContent>
          </Card>

          <details className="rounded-md border p-3 text-xs">
            <summary className="cursor-pointer font-medium">Élő adat (GET /api/player/info)</summary>
            <pre className="mt-2 overflow-x-auto">{JSON.stringify(feed, null, 2)}</pre>
          </details>
        </div>
      </div>
    </div>
  );
}
