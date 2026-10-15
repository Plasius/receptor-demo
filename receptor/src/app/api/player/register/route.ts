import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/audit/log";
import { logger } from "@/server/logger";
import { generateDeviceSecret, hashDeviceSecret, clientIpFrom } from "@/server/signage/player-auth";
import { registerRequestSchema } from "@/server/signage/schemas";

/**
 * POST /api/player/register
 *
 * Exchanges a single-use registration token for a permanent device secret.
 * Unauthenticated by design — the token itself is the credential.
 *
 * Must be served over TLS in production (see DEPLOY.md): the response body
 * carries the only copy of the secret that is ever transmitted.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body." }, { status: 422 });
  }

  const parsed = registerRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body.", issues: parsed.error.issues.map((i) => i.message) },
      { status: 422 },
    );
  }
  const { registrationToken, hardware } = parsed.data;

  const device = await prisma.device.findUnique({
    where: { registrationToken },
    include: { location: { include: { network: true } } },
  });

  // Deliberately distinct codes: an operator debugging a screen in the field
  // needs to tell "wrong token" from "already used" from "expired".
  if (!device) return NextResponse.json({ error: "Unknown registration token." }, { status: 401 });
  if (!device.active) return NextResponse.json({ error: "Device is deactivated." }, { status: 403 });
  if (device.registrationTokenUsedAt) {
    return NextResponse.json({ error: "Registration token already used." }, { status: 409 });
  }
  if (device.registrationTokenExpiresAt && device.registrationTokenExpiresAt < new Date()) {
    return NextResponse.json({ error: "Registration token expired." }, { status: 410 });
  }

  const secret = generateDeviceSecret();
  const now = new Date();

  // Conditional on the token still being unused: two players racing with the
  // same token must not both walk away with a valid secret.
  const claimed = await prisma.device.updateMany({
    where: { id: device.id, registrationToken, registrationTokenUsedAt: null },
    data: {
      playerSecretHash: hashDeviceSecret(secret),
      registeredAt: now,
      registrationTokenUsedAt: now,
      lastSeenAt: now,
      lastSeenIp: clientIpFrom(req),
      // Master data is enriched from what the player reports, but only where
      // the operator left it blank — never overwrite a human-entered value.
      model: device.model ?? hardware.model ?? null,
      playerAppVersion: hardware.appVersion ?? null,
    },
  });
  if (claimed.count === 0) {
    return NextResponse.json({ error: "Registration token already used." }, { status: 409 });
  }

  // A screen whose real resolution differs from master data will fail creative
  // validation in confusing ways, so surface it rather than silently accepting.
  if (
    hardware.screenWidthPx &&
    hardware.screenHeightPx &&
    (hardware.screenWidthPx !== device.resolutionWidth || hardware.screenHeightPx !== device.resolutionHeight)
  ) {
    logger.warn(
      {
        deviceId: device.id,
        assetId: device.assetId,
        masterData: `${device.resolutionWidth}x${device.resolutionHeight}`,
        reported: `${hardware.screenWidthPx}x${hardware.screenHeightPx}`,
      },
      "player reported a resolution that differs from device master data",
    );
  }

  await writeAuditLog({ userId: null, action: "update", entityType: "Device", entityId: device.id });
  logger.info({ deviceId: device.id, assetId: device.assetId }, "player registered");

  return NextResponse.json({
    deviceId: device.id,
    deviceSecret: secret,
    assetId: device.assetId,
    networkId: device.location.network.id,
    networkName: device.location.network.name,
    locationName: device.location.name,
    serverTime: now.toISOString(),
  });
}
