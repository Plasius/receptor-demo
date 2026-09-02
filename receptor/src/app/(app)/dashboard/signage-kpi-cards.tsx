import Link from "next/link";
import { MonitorPlay, PlaySquare, Clapperboard, TriangleAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatPercent } from "@/lib/money";
import { DELIVERY_GUARANTEE_RATIO, type SignageKpis } from "@/server/signage/queries";
import { cn } from "@/lib/utils";

function formatCount(n: number): string {
  return n.toLocaleString("hu-HU");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/**
 * Playout-side headline figures, next to the financial ones.
 *
 * Each card links to the page that can act on it: a number nobody can chase is
 * decoration. The delivery card is the one that costs money — under the
 * contractual guarantee, a shortfall is a make-good or a credit.
 */
export function SignageKpiCards({ kpis, monthLabel }: { kpis: SignageKpis; monthLabel: string }) {
  const fleetProblem = kpis.offlinePlayerCount > 0 || kpis.stalePlaylistCount > 0;
  const deliveryProblem = kpis.campaignsBelowGuarantee > 0;

  return (
    <div>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">
        Kijelzőhálózat és lejátszás ({monthLabel})
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <MonitorPlay className="size-4" /> Lejátszók online
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className={cn("text-3xl font-semibold", fleetProblem && "text-destructive")}>
              {formatCount(kpis.onlinePlayerCount)}
              <span className="text-lg font-normal text-muted-foreground">
                {" / "}
                {formatCount(kpis.registeredPlayerCount)}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {kpis.registeredPlayerCount === 0
                ? "Még egy lejátszó sincs regisztrálva."
                : `${formatCount(kpis.offlinePlayerCount)} offline · ${formatCount(kpis.stalePlaylistCount)} elavult listával`}
            </p>
            <Link href="/lejatszok" className="text-xs underline underline-offset-2">
              Lejátszók
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <PlaySquare className="size-4" /> Lejátszások e hónapban
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-3xl font-semibold">{formatCount(kpis.playsThisMonth)}</p>
            <p className="text-xs text-muted-foreground">
              elvárt: {formatCount(kpis.expectedPlaysThisMonth)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <TriangleAlert className="size-4" /> Teljesítés
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className={cn("text-3xl font-semibold", deliveryProblem && "text-destructive")}>
              {formatPercent(kpis.deliveryRatioThisMonth)}
            </p>
            <p className="text-xs text-muted-foreground">
              {/* A month in progress is naturally below target until it ends;
                  the count of campaigns at risk is the actionable number. */}
              {formatCount(kpis.campaignsBelowGuarantee)} / {formatCount(kpis.activeCampaignCount)} kampány a(z){" "}
              {formatPercent(DELIVERY_GUARANTEE_RATIO)} garancia alatt
            </p>
            <Link href="/kampanyok" className="text-xs underline underline-offset-2">
              Kampányok
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Clapperboard className="size-4" /> Médiatár
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-3xl font-semibold">{formatCount(kpis.mediaAssetCount)}</p>
            <p className="text-xs text-muted-foreground">
              {formatBytes(kpis.mediaBytes)}
              {kpis.networksWithoutFallback > 0 && (
                <span className="text-destructive">
                  {" · "}
                  {formatCount(kpis.networksWithoutFallback)} hálózat tartalék kreatív nélkül
                </span>
              )}
            </p>
            <Link href="/mediatar" className="text-xs underline underline-offset-2">
              Médiatár
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
