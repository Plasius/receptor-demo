"use server";

import { redirect } from "next/navigation";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import QRCode from "qrcode";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/audit/log";
import { createSession, revokeUserSessions } from "@/server/auth/session";
import { requirePermission } from "@/server/auth/guard";
import { LOGIN_LIMITS, clearFailures, lockedForSec, recordFailure } from "@/server/auth/rate-limit";
import { decryptSecret, encryptSecret } from "@/server/settings/crypto";
import { homePathFor } from "@/lib/roles";
import {
  clearPendingLogin,
  generateTotpSecret,
  getPendingUserId,
  regenerateRecoveryCodes,
  relyingParty,
  saveChallenge,
  takeChallenge,
  totpUri,
  trustThisBrowser,
  redeemRecoveryCode,
  verifyTotp,
} from "@/server/auth/two-factor";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

// ─────────────────────────────────────────────────────────────────────────
// Second step at login (/login/masodik-lepes)
// ─────────────────────────────────────────────────────────────────────────

async function finishLogin(userId: string, trust: boolean, method: string): Promise<never> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  clearFailures(`2fa:${userId}`);
  await clearPendingLogin();
  await createSession(userId);
  if (trust) await trustThisBrowser(userId);
  await writeAuditLog({
    userId,
    action: "login",
    entityType: "User",
    entityId: userId,
    changes: { secondFactor: { old: null, new: method }, trusted: { old: null, new: trust } },
  });
  redirect(homePathFor(user.role));
}

async function failed(userId: string): Promise<{ ok: false; error: string }> {
  recordFailure(`2fa:${userId}`, LOGIN_LIMITS.perEmail);
  await writeAuditLog({ userId, action: "2fa_failed", entityType: "User", entityId: userId });
  return { ok: false, error: "Hibás kód. Próbálja újra." };
}

/** Code (authenticator) or recovery code. */
export async function verifyCodeLoginAction(code: string, trust: boolean): Promise<Result> {
  const userId = await getPendingUserId();
  if (!userId) return { ok: false, error: "Lejárt — kérjük, lépjen be újra." };
  const wait = lockedForSec(`2fa:${userId}`);
  if (wait > 0) return { ok: false, error: `Túl sok sikertelen próbálkozás. Próbálja újra ${Math.ceil(wait / 60)} perc múlva.` };

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const clean = code.replace(/\s/g, "");
  if (/^\d{6}$/.test(clean) && user.totpEnabledAt && user.totpSecretEncrypted) {
    const step = verifyTotp(decryptSecret(user.totpSecretEncrypted), clean, new Date(), user.totpLastStep);
    if (step === null) return failed(userId);
    await prisma.user.update({ where: { id: userId }, data: { totpLastStep: step } });
    return finishLogin(userId, trust, "totp");
  }
  if (await redeemRecoveryCode(userId, clean)) return finishLogin(userId, trust, "recovery_code");
  return failed(userId);
}

export async function passkeyLoginOptionsAction(): Promise<Result<{ options: unknown }>> {
  const userId = await getPendingUserId();
  if (!userId) return { ok: false, error: "Lejárt — kérjük, lépjen be újra." };
  const passkeys = await prisma.passkeyCredential.findMany({ where: { userId } });
  if (passkeys.length === 0) return { ok: false, error: "Ehhez a fiókhoz nincs passkey." };
  const { rpID } = await relyingParty();
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: passkeys.map((p) => ({ id: p.credentialId, transports: p.transports ? p.transports.split(",") : undefined })),
  });
  await saveChallenge(userId, "passkey_login", options.challenge);
  return { ok: true, options };
}

export async function passkeyLoginVerifyAction(response: AuthenticationResponseJSON, trust: boolean): Promise<Result> {
  const userId = await getPendingUserId();
  if (!userId) return { ok: false, error: "Lejárt — kérjük, lépjen be újra." };
  const wait = lockedForSec(`2fa:${userId}`);
  if (wait > 0) return { ok: false, error: `Túl sok sikertelen próbálkozás. Próbálja újra ${Math.ceil(wait / 60)} perc múlva.` };

  const challenge = await takeChallenge(userId, "passkey_login");
  const passkey = await prisma.passkeyCredential.findUnique({ where: { credentialId: response.id } });
  if (!challenge || !passkey || passkey.userId !== userId) return failed(userId);

  const { rpID, origin } = await relyingParty();
  try {
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        transports: passkey.transports ? passkey.transports.split(",") : undefined,
      },
    });
    if (!result.verified) return failed(userId);
    await prisma.passkeyCredential.update({
      where: { id: passkey.id },
      data: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() },
    });
  } catch {
    return failed(userId);
  }
  return finishLogin(userId, trust, "passkey");
}

// ─────────────────────────────────────────────────────────────────────────
// Settings (Beállítások → Kétlépcsős belépés): the admin manages their OWN account
// ─────────────────────────────────────────────────────────────────────────

async function me() {
  const actor = await requirePermission("manageSettings");
  return prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
}

/** Step 1 of the authenticator setup: a new secret (not active until confirmed) and its QR code. */
export async function startTotpSetupAction(): Promise<Result<{ qr: string; secret: string }>> {
  const user = await me();
  const secret = generateTotpSecret();
  await prisma.user.update({
    where: { id: user.id },
    data: { totpSecretEncrypted: encryptSecret(secret), totpEnabledAt: null, totpLastStep: null },
  });
  const qr = await QRCode.toDataURL(totpUri(user.email, secret), { margin: 1, width: 220 });
  return { ok: true, qr, secret };
}

/** Step 2: the first code proves the app is set up; recovery codes are issued if there are none yet. */
export async function confirmTotpAction(code: string): Promise<Result<{ recoveryCodes: string[] | null }>> {
  const user = await me();
  if (!user.totpSecretEncrypted) return { ok: false, error: "Előbb indítsa el a beállítást." };
  const step = verifyTotp(decryptSecret(user.totpSecretEncrypted), code.replace(/\s/g, ""), new Date(), null);
  if (step === null) return { ok: false, error: "Hibás kód. Nézze meg újra az alkalmazásban." };
  await prisma.user.update({ where: { id: user.id }, data: { totpEnabledAt: new Date(), totpLastStep: step } });
  const recoveryCodes = (await prisma.recoveryCode.count({ where: { userId: user.id } })) === 0 ? await regenerateRecoveryCodes(user.id) : null;
  await writeAuditLog({ userId: user.id, action: "update", entityType: "User", entityId: user.id, changes: { totp: { old: null, new: "enabled" } } });
  revalidatePath("/beallitasok");
  return { ok: true, recoveryCodes };
}

export async function disableTotpAction(): Promise<Result> {
  const user = await me();
  await prisma.user.update({ where: { id: user.id }, data: { totpSecretEncrypted: null, totpEnabledAt: null, totpLastStep: null } });
  await writeAuditLog({ userId: user.id, action: "update", entityType: "User", entityId: user.id, changes: { totp: { old: "enabled", new: null } } });
  revalidatePath("/beallitasok");
  return { ok: true };
}

export async function passkeyRegisterOptionsAction(): Promise<Result<{ options: unknown }>> {
  const user = await me();
  const existing = await prisma.passkeyCredential.findMany({ where: { userId: user.id } });
  const { rpID } = await relyingParty();
  const options = await generateRegistrationOptions({
    rpName: "Receptor",
    rpID,
    userName: user.email,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports ? p.transports.split(",") : undefined })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  await saveChallenge(user.id, "passkey_register", options.challenge);
  return { ok: true, options };
}

export async function passkeyRegisterVerifyAction(
  response: RegistrationResponseJSON,
  name: string,
): Promise<Result<{ recoveryCodes: string[] | null }>> {
  const user = await me();
  const challenge = await takeChallenge(user.id, "passkey_register");
  if (!challenge) return { ok: false, error: "Lejárt — kezdje újra." };
  const { rpID, origin } = await relyingParty();
  let info;
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!result.verified) return { ok: false, error: "A passkey nem ellenőrizhető." };
    info = result.registrationInfo;
  } catch {
    return { ok: false, error: "A passkey nem ellenőrizhető." };
  }
  await prisma.passkeyCredential.create({
    data: {
      userId: user.id,
      credentialId: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey),
      counter: info.credential.counter,
      transports: (info.credential.transports ?? []).join(","),
      name: name.trim().slice(0, 60) || "Passkey",
    },
  });
  const recoveryCodes = (await prisma.recoveryCode.count({ where: { userId: user.id } })) === 0 ? await regenerateRecoveryCodes(user.id) : null;
  await writeAuditLog({ userId: user.id, action: "update", entityType: "User", entityId: user.id, changes: { passkey: { old: null, new: "added" } } });
  revalidatePath("/beallitasok");
  return { ok: true, recoveryCodes };
}

export async function removePasskeyAction(id: string): Promise<Result> {
  const user = await me();
  await prisma.passkeyCredential.deleteMany({ where: { id, userId: user.id } });
  await writeAuditLog({ userId: user.id, action: "update", entityType: "User", entityId: user.id, changes: { passkey: { old: id, new: "removed" } } });
  revalidatePath("/beallitasok");
  return { ok: true };
}

export async function regenerateRecoveryCodesAction(): Promise<Result<{ recoveryCodes: string[] }>> {
  const user = await me();
  const recoveryCodes = await regenerateRecoveryCodes(user.id);
  await writeAuditLog({ userId: user.id, action: "update", entityType: "User", entityId: user.id, changes: { recoveryCodes: { old: null, new: "regenerated" } } });
  revalidatePath("/beallitasok");
  return { ok: true, recoveryCodes };
}

export async function revokeTrustedDeviceAction(id: string | "all"): Promise<Result> {
  const user = await me();
  await prisma.trustedDevice.deleteMany({ where: { userId: user.id, ...(id === "all" ? {} : { id }) } });
  if (id === "all") await revokeUserSessions(user.id);
  revalidatePath("/beallitasok");
  return { ok: true };
}
