"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, LocateFixed, MapPin } from "lucide-react";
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

/**
 * One page: every site that still has a campaign to photograph, nearest first
 * when the phone knows where it is. Tapping a campaign under a site opens the
 * phone's own photo menu (take photo / library / file); the chosen picture is
 * uploaded at once for that campaign at that site — no further page or step.
 */
export function ProofCapture({ campaigns }: { campaigns: ProofCampaign[] }) {
  const router = useRouter();
  const [position, setPosition] = useState<Position | null>(null);
  const [geoState, setGeoState] = useState<"waiting" | "ok" | "denied" | "unavailable">("waiting");
  const [uploading, setUploading] = useState<string | null>(null);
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
      toast.success(`Feltöltve: ${t.campaignTitle} · ${t.address}`);
      router.refresh();
    } catch {
      toast.error("A képet nem sikerült feltölteni. Próbáld újra, vagy válassz másik képet.");
    } finally {
      setUploading(null);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-6">
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      <div>
        <h1 className="text-2xl font-semibold">Igazolókép</h1>
        <p className="text-muted-foreground">
          Kampányonként és helyszínenként egy kép kell. Koppints a kampányra: fotó készítése vagy kép választása.
        </p>
      </div>
      <GeoLine state={geoState} position={position} onRetry={locate} />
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
              {cs.map((c) => {
                const busy = uploading === `${c.id}:${s.locationId}`;
                return (
                  <Button
                    key={c.id}
                    variant="outline"
                    className="h-11"
                    disabled={uploading !== null}
                    onClick={() =>
                      choose({ campaignId: c.id, campaignTitle: c.title, locationId: s.locationId, address: s.address })
                    }
                  >
                    <Camera className="size-4" /> {busy ? "Feltöltés…" : c.title}
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>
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
