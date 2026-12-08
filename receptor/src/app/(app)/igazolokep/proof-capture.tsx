"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Camera, Check, ChevronRight, LocateFixed, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { distanceMetres, exifDateTaken, isFreshPhoto } from "@/lib/proof-photos";
import { uploadProofPhotoAction } from "@/server/proof-photos/actions";
import type { ProofCampaign, ProofSite } from "@/server/proof-photos/queries";

type Position = { lat: number; lng: number; accuracy: number };

/** Longest side of the uploaded JPEG: sharp enough for the client, small enough for a phone's data. */
const MAX_SIDE = 2560;

function metres(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

/** The photo as a JPEG at most MAX_SIDE wide/high (also turns an iPhone HEIC into JPEG). */
async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", 0.85),
  );
}

/**
 * Taken just now (camera) or an older picture from the library? Decided from
 * the picture's own date; only a fresh photo keeps the phone's position.
 */
async function photoSource(file: File): Promise<"camera" | "upload"> {
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  return isFreshPhoto(exifDateTaken(head), file.lastModified, Date.now()) ? "camera" : "upload";
}

type Target = { campaignId: string; campaignTitle: string; locationId: string; address: string };

type SiteEntry = { site: ProofSite; campaigns: ProofCampaign[]; distance: number | null };

/**
 * Two steps (user, 2026-12-08): first every site that still has a campaign to
 * photograph, nearest first when the phone knows where it is; tapping one opens
 * that site alone — its address in large type, the newest earlier photo of it
 * (to check this is the right room) and its missing campaigns one under the
 * other, after an „Igen, itt vagyok” confirmation. Each campaign opens the phone's own photo menu (take photo / library /
 * file); the picture is uploaded at once and the campaign is ticked off, so the
 * campaigns of one site go in quick sequence.
 */
export function ProofCapture({ campaigns, references }: { campaigns: ProofCampaign[]; references: Record<string, string> }) {
  const router = useRouter();
  const [position, setPosition] = useState<Position | null>(null);
  const [geoState, setGeoState] = useState<"waiting" | "ok" | "denied" | "unavailable">("waiting");
  const [uploading, setUploading] = useState<string | null>(null);
  // The site being photographed: kept as it was when opened, so its campaigns stay
  // listed (ticked) after the page data no longer has them as missing.
  const [open, setOpen] = useState<(SiteEntry & { ref: string | undefined }) | null>(null);
  // The campaigns show only after „Igen, itt vagyok” (user, 2026-12-08): a photo must never be filed under the wrong site.
  const [confirmed, setConfirmed] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());
  // No capture attribute: the phone offers its own menu — take a photo, photo library or file.
  const inputRef = useRef<HTMLInputElement>(null);
  // Which campaign at which site the picture being chosen is for.
  const target = useRef<Target | null>(null);

  function requestPosition() {
    if (!("geolocation" in navigator)) {
      void Promise.resolve().then(() => setGeoState("unavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPosition({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
        setGeoState("ok");
      },
      (e) => setGeoState(e.code === e.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
    );
  }

  function locate() {
    setGeoState("waiting");
    requestPosition();
  }

  useEffect(requestPosition, []);

  // What is still to photograph, by site: one photo per campaign per site, so
  // every site lists the campaigns that still have none there. Nearest first.
  const missingBySite = useMemo<SiteEntry[]>(() => {
    const bySite = new Map<string, { site: ProofSite; campaigns: ProofCampaign[] }>();
    for (const c of campaigns) {
      for (const s of c.sites) {
        if (s.photo) continue;
        const entry = bySite.get(s.locationId) ?? { site: s, campaigns: [] };
        entry.campaigns.push(c);
        bySite.set(s.locationId, entry);
      }
    }
    return [...bySite.values()]
      .map((e) => ({
        ...e,
        distance:
          position && e.site.lat !== null && e.site.lng !== null
            ? distanceMetres(position, { lat: e.site.lat, lng: e.site.lng })
            : null,
      }))
      .sort(
        (a, b) =>
          (a.distance ?? Infinity) - (b.distance ?? Infinity) || a.site.address.localeCompare(b.site.address, "hu"),
      );
  }, [campaigns, position]);
  const missingCount = missingBySite.reduce((n, e) => n + e.campaigns.length, 0);

  function openSite(e: SiteEntry) {
    setDone(new Set());
    // The reference photo as it was when the site was opened: never the one just taken here.
    setOpen({ ...e, ref: references[e.site.locationId] });
    window.scrollTo({ top: 0 });
  }

  function choose(t: Target) {
    target.current = t;
    if (inputRef.current) inputRef.current.value = "";
    inputRef.current?.click();
  }

  async function onFile(file: File | undefined) {
    const t = target.current;
    if (!file || !t) return;
    const key = `${t.campaignId}:${t.locationId}`;
    setUploading(key);
    try {
      const source = await photoSource(file);
      const blob = await toJpeg(file);
      const form = new FormData();
      form.set("campaignId", t.campaignId);
      form.set("locationId", t.locationId);
      form.set("photo", new File([blob], "igazolokep.jpg", { type: "image/jpeg" }));
      form.set("source", source);
      if (position && source === "camera") {
        form.set("lat", String(position.lat));
        form.set("lng", String(position.lng));
        form.set("accuracy", String(position.accuracy));
      }
      const result = await uploadProofPhotoAction(form);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setDone((d) => new Set(d).add(t.campaignId));
      toast.success(`Feltöltve: ${t.campaignTitle}`);
      router.refresh();
    } catch {
      toast.error("A képet nem sikerült feltölteni. Próbáld újra, vagy válassz másik képet.");
    } finally {
      setUploading(null);
    }
  }

  const fileInput = (
    <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
  );

  if (open) {
    const { site: s, campaigns: cs, distance, ref } = open;
    const left = cs.filter((c) => !done.has(c.id)).length;
    return (
      <div className="mx-auto max-w-xl space-y-4 pb-6">
        {fileInput}
        <Button variant="ghost" className="-ml-2 h-10" readOnlySafe onClick={() => setOpen(null)} disabled={uploading !== null}>
          <ArrowLeft className="size-4" /> Helyszínek
        </Button>
        <div>
          <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{s.address}</h1>
          {distance !== null && <p className="text-muted-foreground">Kb. {metres(distance)} innen</p>}
        </div>
        {ref ? (
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Korábbi kép erről a helyszínről — ugyanez a hely?</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/proof-photos/${ref}`} alt="" className="max-h-44 rounded-lg border object-contain" />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Erről a helyszínről még nincs kép.</p>
        )}
        {!confirmed ? (
          <div className="space-y-2 pt-2">
            <p className="text-lg font-semibold">Ezen a helyszínen vagy?</p>
            <Button className="h-14 w-full text-base" readOnlySafe onClick={() => setConfirmed(true)}>
              <Check className="size-5" /> Igen, itt vagyok
            </Button>
            <Button variant="outline" className="h-12 w-full" readOnlySafe onClick={() => setOpen(null)}>
              Nem, vissza a helyszínekhez
            </Button>
          </div>
        ) : (
          <>
            <p className="text-lg font-semibold">
              {left === 0 ? "Ennek a helyszínnek minden képe megvan." : `${left} kampány vár képre`}
            </p>
            <div className="space-y-2">
              {cs.map((c) => {
                const isDone = done.has(c.id);
                const busy = uploading === `${c.id}:${s.locationId}`;
                return (
                  <Button
                    key={c.id}
                    variant={isDone ? "secondary" : "outline"}
                    className="h-14 w-full justify-start text-base"
                    disabled={isDone || uploading !== null}
                    onClick={() =>
                      choose({ campaignId: c.id, campaignTitle: c.title, locationId: s.locationId, address: s.address })
                    }
                  >
                    {isDone ? <Check className="size-5" /> : <Camera className="size-5" />}
                    <span className="truncate">{busy ? "Feltöltés…" : c.title}</span>
                  </Button>
                );
              })}
            </div>
            {left === 0 && (
              <Button className="h-12 w-full" readOnlySafe onClick={() => setOpen(null)}>
                Vissza a helyszínekhez
              </Button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-6">
      <div>
        <h1 className="text-2xl font-semibold">Igazolókép</h1>
        <p className="text-muted-foreground">Válaszd ki a helyszínt, ahol vagy, aztán fotózd le sorban a kampányait.</p>
      </div>
      <GeoLine state={geoState} position={position} onRetry={locate} />
      <p className="text-lg font-semibold">
        {missingCount === 0
          ? "Minden kép megvan."
          : `Még ${missingCount} kép hiányzik, ${missingBySite.length} helyszínen`}
      </p>
      {missingBySite.map((e) => (
        <button
          key={e.site.locationId}
          type="button"
          onClick={() => openSite(e)}
          className="w-full text-left"
        >
          <Card className="transition-colors active:bg-muted">
            <CardContent className="flex items-center gap-2 py-4">
              <MapPin className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="font-medium [overflow-wrap:anywhere]">{e.site.address}</p>
                <p className="text-sm text-muted-foreground">
                  {e.distance !== null && `${metres(e.distance)} · `}
                  {e.campaigns.length} kép hiányzik
                </p>
              </div>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
            </CardContent>
          </Card>
        </button>
      ))}
    </div>
  );
}

function GeoLine({ state, position, onRetry }: { state: string; position: Position | null; onRetry: () => void }) {
  const text =
    state === "waiting"
      ? "Helyzet meghatározása…"
      : state === "ok" && position
        ? `Helyzeted megvan (±${metres(position.accuracy)}), a legközelebbi helyszín van elöl.`
        : state === "denied"
          ? "A telefon nem adta meg a helyzetet, ezért a helyszínek cím szerint vannak sorban."
          : "A helyzet most nem érhető el, ezért a helyszínek cím szerint vannak sorban.";
  return (
    <div className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
      <LocateFixed className="mt-0.5 size-4 shrink-0" />
      <span className="flex-1">{text}</span>
      {state !== "waiting" && (
        <button type="button" onClick={onRetry} className="shrink-0 font-medium underline">
          Újra
        </button>
      )}
    </div>
  );
}
