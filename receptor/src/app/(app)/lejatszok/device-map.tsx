"use client";

import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import L from "leaflet";
import markerIconPng from "leaflet/dist/images/marker-icon.png";
import markerIcon2xPng from "leaflet/dist/images/marker-icon-2x.png";
import markerShadowPng from "leaflet/dist/images/marker-shadow.png";
import "leaflet/dist/leaflet.css";
import { Badge } from "@/components/ui/badge";
import { hu } from "@/lib/hu";

// Leaflet's default marker icon resolves its image paths relative to the
// page bundle, which breaks under Next.js's asset handling — so the package's
// own images are imported as static assets and passed explicitly.
// A static image import is either a URL string or a { src } object depending
// on the bundler, so accept both — an undefined iconUrl crashes the whole map.
const assetUrl = (img: string | { src: string }) => (typeof img === "string" ? img : img.src);
const markerIcon = new L.Icon({
  // Bundled from the leaflet package rather than hot-linked from a CDN (CSP: img-src 'self').
  iconUrl: assetUrl(markerIconPng),
  iconRetinaUrl: assetUrl(markerIcon2xPng),
  shadowUrl: assetUrl(markerShadowPng),
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

export type MappableDevice = {
  id: string;
  assetId: string;
  locationName: string;
  networkName: string;
  active: boolean;
  latitude: number;
  longitude: number;
};

const BUDAPEST_CENTER: [number, number] = [47.4783, 19.0720];

/**
 * Pins only render for devices whose Location has geocoordinates — most
 * don't, since they're entered from an address rather than a map click (see
 * Location.latitude/longitude in schema.prisma). The list view stays the
 * complete one; this is an optional visual cross-check, not a replacement.
 */
export function DeviceMap({
  devices,
  onSelect,
}: {
  devices: MappableDevice[];
  onSelect: (deviceId: string) => void;
}) {
  if (devices.length === 0) {
    return (
      <div className="flex h-[600px] items-center justify-center rounded-md border text-sm text-muted-foreground">
        Egyetlen eszköz helyszínéhez sincs geokoordináta.
      </div>
    );
  }

  const center: [number, number] =
    devices.length > 0
      ? [devices.reduce((s, d) => s + d.latitude, 0) / devices.length, devices.reduce((s, d) => s + d.longitude, 0) / devices.length]
      : BUDAPEST_CENTER;

  return (
    // isolate: Leaflet's internal panes use z-index up to ~700 (tiles,
    // markers, its own popups), which otherwise escapes this container and
    // floats above the app's own dialogs (z-50) — isolation contains all of
    // Leaflet's stacking inside this box instead of leaking past it.
    <div className="h-[600px] overflow-hidden rounded-md border isolate">
      <MapContainer center={center} zoom={12} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {devices.map((d) => (
          <Marker key={d.id} position={[d.latitude, d.longitude]} icon={markerIcon}>
            <Popup>
              <div className="space-y-1">
                <p className="font-mono text-xs font-medium">{d.assetId}</p>
                <p className="text-sm">{d.locationName}</p>
                <p className="text-xs text-muted-foreground">{d.networkName}</p>
                <Badge variant={d.active ? "default" : "outline"}>
                  {d.active ? hu.common.active : hu.common.inactive}
                </Badge>
                <button type="button" className="block text-xs underline" onClick={() => onSelect(d.id)}>
                  {hu.common.edit}
                </button>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
