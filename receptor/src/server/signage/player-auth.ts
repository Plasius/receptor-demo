import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/server/db/client";

/**
 * Bearer authentication for Android players.
 *
 * Deliberately separate from the human auth path (server/auth/guard.ts), which
 * is cookie-session based and unusable from a device. Player routes must never
 * call requirePermission and human routes must never accept a device bearer.
 */

/** 256 bits of randomness, URL-safe so it survives QR codes and shell copy-paste. */
export function generateDeviceSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function generateRegistrationToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * SHA-256, not bcrypt. The secret is machine-generated with 256 bits of
 * entropy, so there is no dictionary to stretch against — bcrypt would only
 * add latency to every 60-second heartbeat. Human passwords still use bcrypt.
 */
export function hashDeviceSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export type AuthenticatedDevice = {
  id: string;
  assetId: string;
  active: boolean;
  networkId: string;
  networkName: string;
  slotCount: number;
  slotDurationSec: number;
  programmaticSlotIndex: number | null;
  fallbackMediaAssetId: string | null;
  locationId: string;
  locationName: string;
  /** The screen's resolution from master data — chooses which rendition this device downloads. */
  screen: { widthPx: number; heightPx: number };
};

export type DeviceAuthResult =
  | { ok: true; device: AuthenticatedDevice }
  | { ok: false; status: 401 | 403; error: string };

function extractBearer(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const [scheme, value] = header.split(" ");
  if (!value || scheme.toLowerCase() !== "bearer") return null;
  return value.trim() || null;
}

/**
 * Resolves the calling device from its bearer secret.
 *
 * Looked up by hash equality rather than by comparing candidates, so no
 * timing-sensitive comparison is involved. The scan is unindexed but runs over
 * a fleet of tens of devices; if the fleet ever grows by orders of magnitude
 * this becomes a unique index on playerSecretHash.
 */
export async function authenticateDevice(req: Request): Promise<DeviceAuthResult> {
  const secret = extractBearer(req);
  if (!secret) return { ok: false, status: 401, error: "Missing bearer token." };

  const device = await prisma.device.findFirst({
    where: { playerSecretHash: hashDeviceSecret(secret) },
    include: { location: { include: { network: true } } },
  });
  if (!device) return { ok: false, status: 401, error: "Invalid or revoked device credential." };
  if (!device.active) return { ok: false, status: 403, error: "Device is deactivated." };

  return {
    ok: true,
    device: {
      id: device.id,
      assetId: device.assetId,
      active: device.active,
      networkId: device.location.network.id,
      networkName: device.location.network.name,
      slotCount: device.location.network.slotCount,
      slotDurationSec: device.location.network.slotDurationSec,
      programmaticSlotIndex: device.location.network.programmaticSlotIndex,
      fallbackMediaAssetId: device.location.network.fallbackMediaAssetId,
      locationId: device.locationId,
      locationName: device.location.name,
      screen: { widthPx: device.resolutionWidth, heightPx: device.resolutionHeight },
    },
  };
}

/** Client IP as seen behind the Caddy reverse proxy documented in DEPLOY.md. */
export function clientIpFrom(req: Request): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip");
}
