"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  issueRegistrationTokenAction,
  revokePlayerAction,
  getRegistrationTokenAction,
  simulatePlayerReportAction,
} from "@/server/signage/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { hu } from "@/lib/hu";

type PlayerRow = {
  id: string;
  assetId: string;
  locationName: string;
  networkName: string;
  active: boolean;
  status: "unregistered" | "online" | "offline";
  lastSeenAt: string | null;
  lastSeenIp: string | null;
  playerAppVersion: string | null;
  clockOffsetSec: number | null;
  clockDriftWarning: boolean;
  reportedPlaylistVersion: string | null;
  currentPlaylistVersion: string | null;
  playlistUpToDate: boolean | null;
  freeStorageBytes: number | null;
  freeMemoryBytes: number | null;
  uptimeSec: number | null;
  screenOn: boolean | null;
  networkType: string | null;
  lastPlaybackError: string | null;
  hasPendingRegistrationToken: boolean;
  registrationTokenExpiresAt: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  online: "Online",
  offline: "Offline",
  unregistered: "Nincs regisztrálva",
};
const STATUS_VARIANT: Record<string, "default" | "destructive" | "outline"> = {
  online: "default",
  offline: "destructive",
  unregistered: "outline",
};

function gb(bytes: number | null): string {
  if (bytes === null) return "—";
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function uptime(sec: number | null): string {
  if (sec === null) return "—";
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  return days > 0 ? `${days} nap ${hours} óra` : `${hours} óra`;
}

export function PlayersSection({
  players,
  canEdit,
  canSimulate,
}: {
  players: PlayerRow[];
  canEdit: boolean;
  canSimulate: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [tokenDialog, setTokenDialog] = useState<{ assetId: string; token: string } | null>(null);

  const offline = players.filter((p) => p.status === "offline");
  const drifting = players.filter((p) => p.clockDriftWarning);
  const stale = players.filter((p) => p.playlistUpToDate === false);

  function handleIssue(player: PlayerRow) {
    startTransition(async () => {
      const issued = await issueRegistrationTokenAction(player.id);
      if (!issued.ok) {
        toast.error(issued.error);
        return;
      }
      const revealed = await getRegistrationTokenAction(player.id);
      if (revealed.ok) setTokenDialog({ assetId: player.assetId, token: revealed.token });
      else toast.error(revealed.error);
    });
  }

  function handleShow(player: PlayerRow) {
    startTransition(async () => {
      const revealed = await getRegistrationTokenAction(player.id);
      if (revealed.ok) setTokenDialog({ assetId: player.assetId, token: revealed.token });
      else toast.error(revealed.error);
    });
  }

  function handleSimulate(player: PlayerRow) {
    startTransition(async () => {
      const result = await simulatePlayerReportAction(player.id);
      if (result.ok) toast.success(`${player.assetId}: szimulált jelentés rögzítve.`);
      else toast.error(result.error);
    });
  }

  function handleRevoke(player: PlayerRow) {
    startTransition(async () => {
      const result = await revokePlayerAction(player.id);
      if (result.ok) toast.success("Hozzáférés visszavonva.");
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-4">
      {(offline.length > 0 || drifting.length > 0 || stale.length > 0) && (
        <Card className="border-destructive">
          <CardContent className="space-y-1 pt-6 text-sm">
            {offline.length > 0 && (
              <p className="font-medium text-destructive">
                {offline.length} képernyő offline: {offline.map((p) => p.assetId).join(", ")}
              </p>
            )}
            {stale.length > 0 && (
              <p>
                {stale.length} képernyőn nem a jelenlegi lista fut (a lefoglalt tartalom még nincs élőben):{" "}
                {stale.map((p) => p.assetId).join(", ")}
              </p>
            )}
            {drifting.length > 0 && (
              <p>
                {drifting.length} képernyő órája elcsúszott — a lejátszási bizonyíték időbélyege megbízhatatlan:{" "}
                {drifting.map((p) => p.assetId).join(", ")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {canSimulate && (
        <Card>
          <CardContent className="pt-6 text-sm">
            <p className="font-medium">Fejlesztői szimuláció</p>
            <p className="text-muted-foreground">
              A „Szimulált jelentés” gomb úgy viselkedik, mintha az adott képernyőn futna az Android lejátszó:
              heartbeat-et küld, és a hónap eddig eltelt óráira lejátszási adatot ír a hálózat aktív, kreatívval
              ellátott foglalásaira. Így a háttérfeladatok és a teljesítés-nézet az Android app elkészülte előtt is
              végigpróbálhatók. A szimulált sorok tartósan meg vannak jelölve (<code>externalRef = SIMULATED</code>),
              és éles környezetben a funkció nem fut le.
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{hu.nav.lejatszok}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Eszköz</TableHead>
                <TableHead>Helyszín</TableHead>
                <TableHead>{hu.common.status}</TableHead>
                <TableHead>Utoljára látva</TableHead>
                <TableHead>Futó lista</TableHead>
                <TableHead>Egészség</TableHead>
                <TableHead className="text-right">{hu.common.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {players.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    {hu.common.noData}
                  </TableCell>
                </TableRow>
              )}
              {players.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono text-xs font-medium">
                    {p.assetId}
                    {p.playerAppVersion && <p className="text-muted-foreground">v{p.playerAppVersion}</p>}
                  </TableCell>
                  <TableCell>
                    {p.locationName}
                    <p className="text-xs text-muted-foreground">{p.networkName}</p>
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[p.status]}>{STATUS_LABEL[p.status]}</Badge>
                    {!p.active && <p className="text-xs text-muted-foreground">inaktív törzsadat</p>}
                  </TableCell>
                  <TableCell className="text-xs">
                    {p.lastSeenAt ? formatDateTime(p.lastSeenAt) : "—"}
                    {p.lastSeenIp && <p className="text-muted-foreground">{p.lastSeenIp}</p>}
                    {p.clockDriftWarning && (
                      <p className="text-destructive">óra-eltérés: {p.clockOffsetSec} mp</p>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {p.playlistUpToDate === null && <span className="text-muted-foreground">—</span>}
                    {p.playlistUpToDate === true && <Badge variant="default">naprakész</Badge>}
                    {p.playlistUpToDate === false && <Badge variant="destructive">elavult</Badge>}
                  </TableCell>
                  <TableCell className="text-xs">
                    <p>tárhely: {gb(p.freeStorageBytes)}</p>
                    <p>üzemidő: {uptime(p.uptimeSec)}</p>
                    {p.networkType && <p>{p.networkType}</p>}
                    {p.lastPlaybackError && <p className="text-destructive">{p.lastPlaybackError}</p>}
                  </TableCell>
                  <TableCell className="space-x-2 text-right">
                    {canEdit && p.hasPendingRegistrationToken && (
                      <Button variant="outline" size="sm" disabled={pending} onClick={() => handleShow(p)}>
                        Token megjelenítése
                      </Button>
                    )}
                    {canEdit && (
                      <Button variant="outline" size="sm" disabled={pending} onClick={() => handleIssue(p)}>
                        {p.status === "unregistered" ? "Token generálása" : "Újraregisztrálás"}
                      </Button>
                    )}
                    {canEdit && p.status !== "unregistered" && (
                      <Button variant="ghost" size="sm" disabled={pending} onClick={() => handleRevoke(p)}>
                        Visszavonás
                      </Button>
                    )}
                    {canSimulate && canEdit && (
                      <Button variant="secondary" size="sm" disabled={pending} onClick={() => handleSimulate(p)}>
                        Szimulált jelentés
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={tokenDialog !== null} onOpenChange={(open) => !open && setTokenDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Regisztrációs token — {tokenDialog?.assetId}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Vigye át ezt a lejátszó alkalmazásba. Egyszer használható, és 7 nap múlva lejár.
          </p>
          <code className="block break-all rounded-md bg-muted p-3 font-mono text-sm">{tokenDialog?.token}</code>
        </DialogContent>
      </Dialog>
    </div>
  );
}
