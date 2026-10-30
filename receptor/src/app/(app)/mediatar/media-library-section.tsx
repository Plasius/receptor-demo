"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReadOnly } from "@/components/read-only";
import Link from "next/link";
import { toast } from "sonner";
import { Upload, Play, Info } from "lucide-react";
import {
  deleteMediaAction,
  removeAudioAction,
  type ActionResult,
} from "@/server/signage/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/dates";
import { hu } from "@/lib/hu";
import { InfoScreenDialog } from "./info-screen-dialog";

const isInfo = (a: { mediaType: string }) => a.mediaType === "info";
const infoPreviewHref = (id: string) => `/mediatar/info/${id}`;

type MediaRow = {
  id: string;
  filename: string;
  mediaType: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  widthPx: number;
  heightPx: number;
  renditions: string[];
  archived: boolean;
  hasAudio: boolean;
  codecName: string | null;
  fps: number | null;
  contentHash: string;
  createdAt: string;
  uploadedByName: string | null;
  usedBy: {
    bookingId: string;
    screenCount: number;
    networkName: string;
    campaignTitle: string | null;
    rotation: boolean;
  }[];
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Operator preview endpoint (cookie auth). Deliberately not the player route,
 * which requires a device bearer token.
 */
function previewUrl(id: string): string {
  return `/api/media/${id}`;
}

export function MediaLibrarySection({ assets }: { assets: MediaRow[] }) {
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [isImage, setIsImage] = useState(false);
  const [preview, setPreview] = useState<MediaRow | null>(null);
  // Archived (all its campaigns over) are kept, just out of the way.
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = assets.filter((a) => a.archived).length;
  const listed = showArchived ? assets : assets.filter((a) => !a.archived);
  const formRef = useRef<HTMLFormElement>(null);

  const router = useRouter();

  function handleUpload(formData: FormData) {
    startTransition(async () => {
      let result: ActionResult;
      try {
        const res = await fetch("/api/media/upload", {
          method: "POST",
          body: formData,
        });
        result = await res.json();
      } catch {
        result = { ok: false, error: "A feltöltés megszakadt." };
      }
      if (result.ok) {
        toast.success("Kreatív feltöltve.");
        if (result.notice) toast.info(result.notice);
        formRef.current?.reset();
        setIsImage(false);
        // The upload goes through a route handler, not a server action, so the
        // list is re-fetched explicitly to show the new creative.
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleRemoveAudio(a: MediaRow) {
    if (
      !window.confirm(
        `Hangsáv eltávolítása: ${a.filename}\n\nKészül egy hang nélküli változat, és a kampányai arra váltanak.`,
      )
    )
      return;
    startTransition(async () => {
      const result = await removeAudioAction(a.id);
      if (result.ok) toast.success(result.notice ?? "Hangsáv eltávolítva.");
      else toast.error(result.error);
    });
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      const result = await deleteMediaAction(id);
      if (result.ok) toast.success("Kreatív törölve.");
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <form
            ref={formRef}
            action={handleUpload}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="space-y-2">
              <Label htmlFor="file">Fájl</Label>
              <Input
                id="file"
                name="file"
                type="file"
                accept="video/mp4,video/quicktime,video/webm,image/png,image/jpeg,image/webp"
                required
                disabled={readOnly}
                className="max-w-sm"
                onChange={(e) =>
                  setIsImage(
                    Boolean(e.target.files?.[0]?.type.startsWith("image/")),
                  )
                }
              />
            </div>
            {/* A still has no intrinsic duration, so it must be supplied. */}
            {isImage && (
              <div className="space-y-2">
                <Label htmlFor="durationSec">Lejátszási hossz (mp)</Label>
                <Input
                  id="durationSec"
                  name="durationSec"
                  type="number"
                  min={1}
                  defaultValue={10}
                  className="w-40"
                />
              </div>
            )}
            <Button type="submit" disabled={pending}>
              <Upload className="size-4" />
              {pending
                ? "Feltöltés és ellenőrzés… (4K átkódolás akár 1–2 perc)"
                : "Feltöltés"}
            </Button>
            <div className="ml-auto">
              <InfoScreenDialog />
            </div>
          </form>
          <p className="mt-3 text-xs text-muted-foreground">
            A felbontást, kodeket, képkockasebességet és videónál a hosszt a
            rendszer a fájlból olvassa ki (ffprobe), nem kézi bevitelből.{" "}
            Elvárások az ügyfélnek:{" "}
            <a
              href="/api/spec/creative"
              target="_blank"
              rel="noopener"
              className="font-medium underline"
            >
              anyagleadási specifikáció (PDF)
            </a>
            .
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{hu.nav.mediatar}</CardTitle>
            {archivedCount > 0 && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                />
                Archiváltak mutatása ({archivedCount})
              </label>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Fájl</TableHead>
                <TableHead>Formátum</TableHead>
                <TableHead>Feltöltve</TableHead>
                <TableHead>Hol használjuk</TableHead>
                <TableHead className="text-right">
                  {hu.common.actions}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {listed.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-center text-muted-foreground"
                  >
                    {hu.common.noData}
                  </TableCell>
                </TableRow>
              )}
              {listed.map((a) => (
                <TableRow
                  key={a.id}
                  className={a.archived ? "opacity-60" : undefined}
                >
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-3">
                      {/* Screens are portrait, so the thumbnail box is too — a
                          landscape crop would misrepresent the creative. */}
                      {isInfo(a) ? (
                        <Link
                          href={infoPreviewHref(a.id)}
                          title="Előnézet élő adatokkal"
                          className="flex h-16 w-9 shrink-0 items-center justify-center rounded border bg-[#0b1220] text-sky-300"
                        >
                          <Info className="size-4" />
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPreview(a)}
                          title="Megtekintés"
                          className="relative h-16 w-9 shrink-0 overflow-hidden rounded border bg-muted"
                        >
                          {a.mediaType === "video" ? (
                            <>
                              {/* #t=0.1 asks the browser for a frame instead of a
                                black poster; metadata-only keeps the list light. */}
                              <video
                                src={`${previewUrl(a.id)}#t=0.1`}
                                preload="metadata"
                                muted
                                playsInline
                                className="h-full w-full object-cover"
                              />
                              <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                                <Play className="size-4" />
                              </span>
                            </>
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element -- local stream route, not an optimisable static asset
                            <img
                              src={previewUrl(a.id)}
                              alt={a.filename}
                              className="h-full w-full object-cover"
                            />
                          )}
                        </button>
                      )}
                      <div className="min-w-0">
                        <p className="[overflow-wrap:anywhere]">{a.filename}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {a.contentHash.slice(0, 12)}…
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  {/* Type, resolution, length and size in one cell, so the table fits a laptop window. */}
                  <TableCell>
                    <Badge variant="outline">
                      {isInfo(a)
                        ? "Infó (élő)"
                        : a.mediaType === "video"
                          ? "Videó"
                          : "Kép"}
                    </Badge>
                    <p className="mt-1">
                      {isInfo(a)
                        ? "bármely felbontás"
                        : `${a.widthPx}×${a.heightPx}`}{" "}
                      · {a.durationSec} mp
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[
                        a.codecName,
                        a.fps ? `${a.fps.toFixed(0)} fps` : null,
                        isInfo(a) ? null : formatBytes(a.sizeBytes),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {a.hasAudio && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                        hangsávval
                      </p>
                    )}
                    {a.renditions.length > 0 && (
                      <p
                        className="text-xs text-muted-foreground"
                        title="A képernyők ezeket a változatokat töltik le (videónál az egységes lejátszási változatot); a kreatív neve és fájlja nem változik"
                      >
                        + {a.renditions.join(", ")}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    {formatDate(a.createdAt)}
                    {a.uploadedByName && (
                      <p className="text-xs text-muted-foreground">
                        {a.uploadedByName}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    {a.archived ? (
                      <Badge
                        variant="secondary"
                        title="Minden kampánya lejárt vagy le lett mondva"
                      >
                        Archivált
                      </Badge>
                    ) : (
                      a.usedBy.length === 0 && (
                        <span className="text-muted-foreground">
                          — nincs használatban —
                        </span>
                      )
                    )}
                    {a.usedBy.map((u) => (
                      <p
                        key={`${u.bookingId}-${u.rotation}`}
                        className="text-xs"
                      >
                        {u.rotation && (
                          <Badge variant="secondary">körbeforgó</Badge>
                        )}{" "}
                        {u.networkName} · {u.screenCount} képernyő
                        {u.campaignTitle ? ` · ${u.campaignTitle}` : ""}
                      </p>
                    ))}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-col items-end gap-1">
                      {isInfo(a) ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          nativeButton={false}
                          render={
                            <Link href={infoPreviewHref(a.id)}>
                              Megtekintés
                            </Link>
                          }
                        />
                      ) : (
                        <Button
                          readOnlySafe
                          variant="ghost"
                          size="sm"
                          onClick={() => setPreview(a)}
                        >
                          Megtekintés
                        </Button>
                      )}
                      {a.hasAudio && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => handleRemoveAudio(a)}
                        >
                          Hangsáv eltávolítása
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => handleDelete(a.id)}
                      >
                        {hu.common.delete}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={preview !== null}
        onOpenChange={(open) => !open && setPreview(null)}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{preview?.filename}</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-3">
              <div className="flex max-h-[65vh] justify-center overflow-hidden rounded-md bg-black">
                {preview.mediaType === "video" ? (
                  <video
                    key={preview.id}
                    src={previewUrl(preview.id)}
                    controls
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="max-h-[65vh] w-auto"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- local stream route, not an optimisable static asset
                  <img
                    src={previewUrl(preview.id)}
                    alt={preview.filename}
                    className="max-h-[65vh] w-auto"
                  />
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {preview.widthPx}×{preview.heightPx} · {preview.durationSec} mp
                · {formatBytes(preview.sizeBytes)}
                {preview.codecName ? ` · ${preview.codecName}` : ""}
                {preview.fps ? ` · ${preview.fps.toFixed(0)} fps` : ""}
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
