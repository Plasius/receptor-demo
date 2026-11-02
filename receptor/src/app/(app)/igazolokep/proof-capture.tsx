"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Camera, Check, LocateFixed, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatDate, formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";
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

function startLabel(c: ProofCampaign, today: string): string | null {
  if (c.startDate === today) return "Ma indul";
  if (c.startDate > today) return "Holnap indul";
  return null;
}

export function ProofCapture({ campaigns, today }: { campaigns: ProofCampaign[]; today: string }) {
  const router = useRouter();
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [geoState, setGeoState] = useState<"waiting" | "ok" | "denied" | "unavailable">("waiting");
  const [locationId, setLocationId] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string; source: "camera" | "upload" } | null>(null);
  const [pending, startTransition] = useTransition();
  // No capture attribute: the phone offers its own menu — take a photo, photo library or file.
  const inputRef = useRef<HTMLInputElement>(null);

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

  // Ask for the position at once, so it is ready by the time a campaign is picked.
  useEffect(requestPosition, []);

  const campaign = campaigns.find((c) => c.id === campaignId) ?? null;

  // The campaign's sites, nearest first when the phone knows where it is.
  const sites = useMemo(() => {
    if (!campaign) return [];
    const withDistance = campaign.sites.map((s) => ({
      ...s,
      distance:
        position && s.lat !== null && s.lng !== null ? distanceMetres(position, { lat: s.lat, lng: s.lng }) : null,
    }));
    return withDistance.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  }, [campaign, position]);

  // The most likely site is picked for the user until they tap another.
  const nearestId = sites[0] && sites[0].distance !== null ? sites[0].locationId : null;
  const selectedId = locationId ?? nearestId;
  const site = sites.find((s) => s.locationId === selectedId) ?? null;

  function pickCampaign(id: string | null, siteId: string | null = null) {
    setCampaignId(id);
    setLocationId(siteId);
    clearPhoto();
  }

  /**
   * A campaign tapped in the list: with a known position its nearest site is
   * picked and the photo menu opens at once (the preview names the site before
   * upload); without one, the campaign's sites are shown to choose from.
   */
  function openCampaign(c: ProofCampaign) {
    const nearest = position
      ? c.sites
          .filter((s) => s.lat !== null && s.lng !== null)
          .map((s) => ({ id: s.locationId, d: distanceMetres(position, { lat: s.lat!, lng: s.lng! }) }))
          .sort((a, b) => a.d - b.d)[0]
      : undefined;
    pickCampaign(c.id, nearest?.id ?? null);
    if (nearest) openPicker();
  }

  // What is still to photograph, by site: one photo per campaign per site, so
  // every site lists the campaigns that still have none there. Nearest first.
  const missingBySite = useMemo(() => {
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

  function openPicker() {
    inputRef.current?.click();
  }

  function clearPhoto() {
    setPhoto((p) => {
      if (p) URL.revokeObjectURL(p.url);
      return null;
    });
    if (inputRef.current) inputRef.current.value = "";
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      const source = await photoSource(file);
      const blob = await toJpeg(file);
      clearPhoto();
      setPhoto({ blob, url: URL.createObjectURL(blob), source });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      toast.error("A képet nem sikerült megnyitni. Próbáld újra, vagy válassz másik képet.");
    }
  }

  function upload() {
    if (!campaign || !site || !photo) return;
    const form = new FormData();
    form.set("campaignId", campaign.id);
    form.set("locationId", site.locationId);
    form.set("photo", new File([photo.blob], "igazolokep.jpg", { type: "image/jpeg" }));
    form.set("source", photo.source);
    if (position && photo.source === "camera") {
      form.set("lat", String(position.lat));
      form.set("lng", String(position.lng));
      form.set("accuracy", String(position.accuracy));
    }
    startTransition(async () => {
      const result = await uploadProofPhotoAction(form);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Feltöltve: ${site.address}`);
      clearPhoto();
      router.refresh();
    });
  }

  // One camera input for both views, so a tap can open it before the campaign view has rendered.
  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={(e) => onFile(e.target.files?.[0])}
    />
  );

  if (!campaign) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        {fileInput}
        <div>
          <h1 className="text-2xl font-semibold">Igazolókép</h1>
          <p className="text-muted-foreground">Kampányonként és helyszínenként egy kép kell, a kampány indulásakor.</p>
        </div>
        <GeoLine state={geoState} position={position} onRetry={locate} />
        {campaigns.length === 0 && (
          <p className="text-muted-foreground">Ma nem fut és holnap nem indul kampány.</p>
        )}
        {campaigns.length > 0 && (
          <div className="space-y-2">
            <p className="text-lg font-semibold">
              {missingCount === 0
                ? "Minden kép megvan."
                : `Még ${missingCount} kép hiányzik, ${missingBySite.length} helyszínen`}
            </p>
            {missingBySite.map(({ site: s, campaigns: cs, distance }) => (
              <Card key={s.locationId}>
                <CardContent className="space-y-2 py-3">
                  <div className="flex items-start gap-2">
                    <MapPin className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium [overflow-wrap:anywhere]">{s.address}</p>
                      <p className="text-sm text-muted-foreground">
                        {distance !== null && `${metres(distance)} · `}
                        {cs.length} kép hiányzik
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {cs.map((c) => (
                      <Button
                        key={c.id}
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          // Straight on to the camera for this campaign at this site.
                          pickCampaign(c.id, s.locationId);
                          openPicker();
                        }}
                      >
                        <Camera className="size-4" /> {c.title}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))}
            <p className="pt-2 text-lg font-semibold">Kampányok</p>
          </div>
        )}
        {campaigns.map((c) => {
          const done = c.sites.filter((s) => s.photo).length;
          const label = startLabel(c, today);
          return (
            <button key={c.id} type="button" onClick={() => openCampaign(c)} className="block w-full text-left">
              <Card className="transition-colors hover:bg-muted/50">
                <CardContent className="flex items-center justify-between gap-3 py-4">
                  <div className="min-w-0">
                    <p className="text-lg font-semibold [overflow-wrap:anywhere]">{c.title}</p>
                    <p className="text-muted-foreground [overflow-wrap:anywhere]">{c.clientName}</p>
                    <p className="text-sm text-muted-foreground">
                      {formatDate(c.startDate)} – {formatDate(c.lastDay)}
                      {label && <span className="ml-2 font-semibold text-foreground">{label}</span>}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1 text-sm font-semibold",
                      done === c.sites.length ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900",
                    )}
                  >
                    {done}/{c.sites.length} kép
                  </span>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {fileInput}
      <Button variant="ghost" className="-ml-2" onClick={() => pickCampaign(null)}>
        <ArrowLeft className="size-4" /> Kampányok
      </Button>
      <div>
        <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{campaign.title}</h1>
        <p className="text-muted-foreground">{campaign.clientName}</p>
      </div>

      <GeoLine state={geoState} position={position} onRetry={locate} />

      {/* The photo step sits right under the position line, so after picking a site nothing needs scrolling. */}
      {site && (
        <div className="space-y-3">
          {photo ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview */}
              <img src={photo.url} alt="Az elkészült fotó" className="max-h-[42vh] w-full rounded-lg border object-contain" />
              <Button size="lg" className="h-14 w-full text-lg" onClick={upload} disabled={pending}>
                {pending ? "Feltöltés…" : `Feltöltés: ${site.address}`}
              </Button>
              <Button size="lg" variant="outline" className="h-12 w-full" onClick={openPicker} disabled={pending}>
                <Camera className="size-4" /> Másik kép
              </Button>
            </>
          ) : (
            <p className="rounded-lg border border-dashed px-3 py-3 text-center text-sm text-muted-foreground">
              Koppints a helyszínre: fotó készítése vagy kép választása.
            </p>
          )}
        </div>
      )}

      <div className="space-y-2 pb-6">
        <p className="font-medium">Helyszín</p>
        {sites.map((s, i) => (
          <SiteRow
            key={s.locationId}
            site={s}
            distance={s.distance}
            nearest={i === 0 && s.distance !== null}
            selected={s.locationId === selectedId}
            onSelect={() => {
              setLocationId(s.locationId);
              clearPhoto();
              // Picking a site goes straight on to the phone's photo menu.
              openPicker();
            }}
          />
        ))}
      </div>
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
          ? "A telefon nem adta meg a helyzetet. Válaszd ki a helyszínt kézzel, vagy engedélyezd a helymeghatározást."
          : "A helyzet most nem érhető el. Válaszd ki a helyszínt kézzel.";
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

function SiteRow({
  site,
  distance,
  nearest,
  selected,
  onSelect,
}: {
  site: ProofSite;
  distance: number | null;
  nearest: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-colors",
        selected ? "border-primary bg-primary/5 ring-2 ring-primary" : "hover:bg-muted/50",
      )}
    >
      <MapPin className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="font-medium [overflow-wrap:anywhere]">{site.address}</p>
        <p className="text-sm text-muted-foreground">
          {distance !== null && metres(distance)}
          {nearest && " · legközelebbi"}
          {site.photo && ` · fotó: ${formatDateTime(site.photo.takenAt)}`}
        </p>
      </div>
      {site.photo && <Check className="size-5 shrink-0 text-emerald-600" />}
    </button>
  );
}
