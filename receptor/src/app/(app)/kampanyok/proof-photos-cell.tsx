"use client";

import { useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Camera, Download, Presentation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { formatDateTime } from "@/lib/dates";
import { PreparedDownload } from "./prepared-download";
import { deleteProofPhotoAction, setProofPhotosNotNeededAction } from "@/server/proof-photos/actions";

type ProofSite = {
  locationId: string;
  address: string;
  /** uploaded: chosen from the phone rather than taken on the spot. */
  photo: { id: string; takenAt: string; uploaded: boolean } | null;
};

/**
 * Igazolókép: one photo per site, taken on the phone page at the start of the
 * campaign. Shows how many are still missing and where; the ZIP is the folder
 * that goes to the client.
 */
export function ProofPhotosCell({
  campaignId,
  title,
  sites,
  notNeeded,
  canPhotograph,
  canEdit,
}: {
  campaignId: string;
  title: string;
  sites: ProofSite[];
  /** Ticked „Nem kell igazolókép”: not on the phone page, nothing counts as missing. */
  notNeeded: boolean;
  canPhotograph: boolean;
  /** May tick „Nem kell igazolókép” (manageCampaigns). */
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const done = sites.filter((s) => s.photo).length;
  const missing = sites.filter((s) => !s.photo);
  if (sites.length === 0) return <span className="text-xs text-muted-foreground">—</span>;

  function remove(photoId: string, address: string) {
    if (!window.confirm(`Törlöd a képet? ${address}`)) return;
    startTransition(async () => {
      const result = await deleteProofPhotoAction(photoId);
      if (result.ok) toast.success("Kép törölve.");
      else toast.error(result.error);
    });
  }

  function toggleNotNeeded(value: boolean) {
    startTransition(async () => {
      const result = await setProofPhotosNotNeededAction(campaignId, value);
      if (!result.ok) toast.error(result.error);
    });
  }

  const notNeededBox = canEdit ? (
    <label className="flex items-center gap-1.5 text-muted-foreground">
      <input
        type="checkbox"
        className="size-3.5"
        checked={notNeeded}
        disabled={pending}
        onChange={(e) => toggleNotNeeded(e.target.checked)}
      />
      Nem kell igazolókép
    </label>
  ) : notNeeded ? (
    <span className="text-muted-foreground">Nem kell igazolókép</span>
  ) : null;

  // Not needed and nothing taken: only the tick, no counter.
  if (notNeeded && done === 0) return <div className="flex flex-col items-start gap-1 text-xs">{notNeededBox}</div>;

  return (
    <div className="flex flex-col items-start gap-1 text-xs">
      <Dialog>
        <DialogTrigger
          render={
            <Button readOnlySafe size="sm" variant="ghost" className="h-6 px-1 text-xs">
              <Camera className="size-3.5" />
              {done}/{sites.length} kép{missing.length > 0 && !notNeeded ? ` · ${missing.length} hiányzik` : ""}
            </Button>
          }
        />
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Igazolóképek — {title}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-wrap items-start gap-3 text-sm">
            <span>
              {done}/{sites.length} helyszín kész
            </span>
            {done > 0 && (
              <PreparedDownload
                statusUrl={`/api/campaigns/${campaignId}/proof-photos/status?kind=zip`}
                downloadUrl={`/api/campaigns/${campaignId}/proof-photos`}
              >
                <Download className="size-4" /> Letöltés mappaként (ZIP)
              </PreparedDownload>
            )}
            <PreparedDownload
              statusUrl={`/api/campaigns/${campaignId}/proof-photos/status?kind=pptx`}
              downloadUrl={`/api/campaigns/${campaignId}/proof-photos/pptx`}
            >
              <Presentation className="size-4" /> Igazoló PPT
            </PreparedDownload>
            {canPhotograph && missing.length > 0 && !notNeeded && (
              <Link href="/igazolokep" className="inline-flex items-center gap-1 font-medium underline">
                <Camera className="size-4" /> Fotózás telefonon
              </Link>
            )}
          </div>
          {missing.length > 0 && !notNeeded && (
            <div className="text-sm">
              <p className="font-medium">Még nincs kép ({missing.length}):</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {missing.map((s) => (
                  <li key={s.locationId}>{s.address}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {sites
              .filter((s) => s.photo)
              .map((s) => (
                <figure key={s.locationId} className="space-y-1">
                  <a href={`/api/proof-photos/${s.photo!.id}`} target="_blank" rel="noopener">
                    {/* eslint-disable-next-line @next/next/no-img-element -- private, session-checked image */}
                    <img
                      src={`/api/proof-photos/${s.photo!.id}`}
                      alt={s.address}
                      loading="lazy"
                      className="aspect-[3/4] w-full rounded border object-cover"
                    />
                  </a>
                  <figcaption className="text-xs">
                    <p className="font-medium [overflow-wrap:anywhere]">{s.address}</p>
                    <p className="text-muted-foreground">
                      {formatDateTime(s.photo!.takenAt)}
                      {s.photo!.uploaded && " · feltöltött kép"}
                    </p>
                    {canPhotograph && (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => remove(s.photo!.id, s.address)}
                        className="text-destructive underline"
                      >
                        Törlés
                      </button>
                    )}
                  </figcaption>
                </figure>
              ))}
          </div>
        </DialogContent>
      </Dialog>
      {notNeededBox}
    </div>
  );
}
