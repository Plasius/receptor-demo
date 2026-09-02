"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Download } from "lucide-react";

/**
 * Full backup download (database + full storage, media included) as one
 * tar.gz from /api/backup/full. A plain link rather than a server action +
 * blob handoff: the file can be large, and the browser's native download
 * handles that better than holding the whole thing in memory first.
 *
 * Deliberately no matching upload/restore control here — restoring means
 * overwriting the database a running server has open, which needs the app
 * stopped first. That is deploy/restore.sh, run on the server by an operator,
 * not a button in a page the app itself is serving from the data being
 * replaced.
 */
export function BackupSection() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Biztonsági mentés</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Az adatbázis és a teljes storage könyvtár (dokumentumok, számla-PDF-ek és a médiatár) egyetlen
          letölthető csomagban. Az ütemezett, éjszakánkénti mentés a szerveren fut és a médiát külön, ritkábban
          menti — ez a gomb mindig mindent egybecsomagol, azonnal.
        </p>
        <a className={buttonVariants({ variant: "default" })} href="/api/backup/full">
          <Download className="size-4" />
          Teljes mentés letöltése
        </a>
        <p className="text-xs text-muted-foreground">
          Visszaállításhoz a szervert le kell állítani — lásd <code>deploy/restore.sh</code> a{" "}
          <code>DEPLOY.md</code>-ben leírtak szerint. Ez a felület nem tud éles adatbázist felülírni, amíg az
          alkalmazás fut.
        </p>
      </CardContent>
    </Card>
  );
}
