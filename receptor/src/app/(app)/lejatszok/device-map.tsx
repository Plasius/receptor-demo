"use client";

import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Badge } from "@/components/ui/badge";
import { hu } from "@/lib/hu";
import type { PinState } from "./pin-state";

/** One colour per state, worst first in the legend: offline, stale playlist, fine, not reporting. */
// `z` stacks worse states on top, so a problem screen sharing a spot with others is never hidden.
const PIN: Record<PinState, { color: string; label: string; z: number }> = {
  offline: { color: "#dc2626", label: "Offline", z: 3000 },
  stale: { color: "#f59e0b", label: "Online, elavult lejátszási lista", z: 2000 },
  ok: { color: "#16a34a", label: "Online, naprakész lista", z: 1000 },
  unknown: { color: "#9ca3af", label: "Nincs regisztrálva / nincs adat", z: 0 },
};

// Drawn as an inline SVG divIcon rather than Leaflet's default PNG marker, so
// the colour can carry the device's state (and no image import is needed).
const icons = Object.fromEntries(
  (Object.keys(PIN) as PinState[]).map((state) => [
    state,
    L.divIcon({
      className: "",
      html: `<svg width="26" height="38" viewBox="0 0 26 38" xmlns="http://www.w3.org/2000/svg"><path d="M13 1C6.4 1 1 6.3 1 12.9 1 22 13 37 13 37s12-15 12-24.1C25 6.3 19.6 1 13 1z" fill="${PIN[state].color}" stroke="#fff" stroke-width="2"/><circle cx="13" cy="13" r="4.5" fill="#fff"/></svg>`,
      iconSize: [26, 38],
      iconAnchor: [13, 37],
      popupAnchor: [0, -32],
    }),
  ]),
) as Record<PinState, L.DivIcon>;

export type MappableDevice = {
  id: string;
  assetId: string;
  locationName: string;
  networkName: string;
  active: boolean;
  state: PinState;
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

  const legend = (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {(Object.keys(PIN) as PinState[]).map((state) => (
        <span key={state} className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: PIN[state].color }} />
          {PIN[state].label} ({devices.filter((d) => d.state === state).length})
        </span>
      ))}
    </div>
  );

  return (
    // isolate: Leaflet's internal panes use z-index up to ~700 (tiles,
    // markers, its own popups), which otherwise escapes this container and
    // floats above the app's own dialogs (z-50) — isolation contains all of
    // Leaflet's stacking inside this box instead of leaking past it.
    <div className="space-y-2">
      {legend}
      <div className="h-[600px] overflow-hidden rounded-md border isolate">
      <MapContainer center={center} zoom={12} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {devices.map((d) => (
          <Marker key={d.id} position={[d.latitude, d.longitude]} icon={icons[d.state]} zIndexOffset={PIN[d.state].z}>
            <Popup>
              <div className="space-y-1">
                <p className="font-mono text-xs font-medium">{d.assetId}</p>
                <p className="text-sm">{d.locationName}</p>
                <p className="text-xs text-muted-foreground">{d.networkName}</p>
                <p className="flex items-center gap-1.5 text-xs">
                  <span className="inline-block size-2.5 rounded-full" style={{ background: PIN[d.state].color }} />
                  {PIN[d.state].label}
                </p>
                {!d.active && <Badge variant="outline">{hu.common.inactive}</Badge>}
                <button type="button" className="block text-xs underline" onClick={() => onSelect(d.id)}>
                  {hu.common.edit}
                </button>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
      </div>
      {legend}
    </div>
  );
}
