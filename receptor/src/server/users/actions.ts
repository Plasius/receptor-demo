"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { hashPassword } from "@/server/auth/password";
import { revokeUserSessions } from "@/server/auth/session";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import { describeDeleteBlockers } from "@/lib/delete-guard";
import { ROLES } from "@/lib/roles";
import { setSetting, SETTING_KEYS, type SettingKey } from "@/server/settings/service";

const createUserSchema = z.object({
  // Stored lower-case: the login form lower-cases what it is given.
  email: z.string().trim().toLowerCase().email(),
  name: z.string().min(1),
  role: z.enum(ROLES),
  password: z.string().min(8, "A jelszó legalább 8 karakter legyen."),
});

export type ActionResult = { ok: true } | { ok: false; error: string };

export async function createUserAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageUsers");

  const parsed = createUserSchema.safeParse({
    email: formData.get("email"),
    name: formData.get("name"),
    role: formData.get("role"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  }

  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existing) {
    return { ok: false, error: "Már létezik felhasználó ezzel az e-mail címmel." };
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const user = await prisma.user.create({
    data: {
      email: parsed.data.email,
      name: parsed.data.name,
      role: parsed.data.role,
      passwordHash,
    },
  });

  await writeAuditLog({
    userId: actor.id,
    action: "create",
    entityType: "User",
    entityId: user.id,
  });

  revalidatePath("/beallitasok");
  return { ok: true };
}

export async function setUserRoleAction(userId: string, role: (typeof ROLES)[number]): Promise<ActionResult> {
  const actor = await requirePermission("manageUsers");
  const before = await prisma.user.findUnique({ where: { id: userId } });
  if (!before) return { ok: false, error: "Nincs ilyen felhasználó." };

  await prisma.user.update({ where: { id: userId }, data: { role } });
  // Sessions are re-checked per request, but a role change is a security
  // event: make the user sign in again under the new role.
  if (before.role !== role) await revokeUserSessions(userId);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "User",
    entityId: userId,
    changes: diffFields(before, { role }),
  });

  revalidatePath("/beallitasok");
  return { ok: true };
}

export async function setUserActiveAction(userId: string, active: boolean): Promise<ActionResult> {
  const actor = await requirePermission("manageUsers");
  const before = await prisma.user.findUnique({ where: { id: userId } });
  if (!before) return { ok: false, error: "Nincs ilyen felhasználó." };
  if (userId === actor.id && !active) {
    return { ok: false, error: "A saját fiókját nem tilthatja le." };
  }

  await prisma.user.update({ where: { id: userId }, data: { active } });
  if (!active) await revokeUserSessions(userId);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "User",
    entityId: userId,
    changes: diffFields(before, { active }),
  });

  revalidatePath("/beallitasok");
  return { ok: true };
}

const resetPasswordSchema = z.object({
  userId: z.string().min(1),
  password: z.string().min(8, "A jelszó legalább 8 karakter legyen."),
});

export async function resetPasswordAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageUsers");
  const parsed = resetPasswordSchema.safeParse({
    userId: formData.get("userId"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  }

  const passwordHash = await hashPassword(parsed.data.password);
  await prisma.user.update({ where: { id: parsed.data.userId }, data: { passwordHash } });
  // A reset usually means the old password is compromised: end every session made with it.
  await revokeUserSessions(parsed.data.userId);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "User",
    entityId: parsed.data.userId,
    changes: { password: { old: "***", new: "***" } },
  });

  revalidatePath("/beallitasok");
  return { ok: true };
}

const settingSchema = z.object({
  key: z.enum(SETTING_KEYS),
  value: z.string(),
});

export async function updateSettingAction(key: SettingKey, value: string): Promise<ActionResult> {
  const actor = await requirePermission("manageSettings");
  const parsed = settingSchema.safeParse({ key, value });
  if (!parsed.success) {
    return { ok: false, error: "Érvénytelen beállítás." };
  }

  await setSetting(parsed.data.key, parsed.data.value);
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Setting",
    entityId: parsed.data.key,
  });

  revalidatePath("/beallitasok");
  return { ok: true };
}

/**
 * Deletes a user account.
 *
 * Only a user who has not yet done anything can be deleted — an account created
 * by mistake or for someone who never started. As soon as they have authored a
 * record, deactivation is the answer instead: the audit trail names who did
 * what, and a deleted author turns every one of those entries into an
 * unattributable action.
 *
 * Sessions cascade, so deleting also signs the account out everywhere.
 */
export async function deleteUserAction(userId: string): Promise<ActionResult> {
  const actor = await requirePermission("manageUsers");
  const existing = await prisma.user.findUnique({ where: { id: userId } });
  if (!existing) return { ok: false, error: "Nincs ilyen felhasználó." };

  if (userId === actor.id) return { ok: false, error: "Saját fiók nem törölhető." };

  const [auditLogs, documents, financeEntries, invoices, deadlines, campaigns, mediaAssets] =
    await Promise.all([
      prisma.auditLog.count({ where: { userId } }),
      prisma.document.count({ where: { uploadedById: userId } }),
      prisma.financeEntry.count({ where: { createdById: userId } }),
      prisma.invoice.count({ where: { createdById: userId } }),
      prisma.deadline.count({ where: { ownerUserId: userId } }),
      prisma.campaign.count({ where: { createdById: userId } }),
      prisma.mediaAsset.count({ where: { uploadedById: userId } }),
    ]);

  const blocked = describeDeleteBlockers("felhasználó", [
    { label: "napló-bejegyzés", count: auditLogs },
    { label: "dokumentum", count: documents },
    { label: "pénzügyi tétel", count: financeEntries },
    { label: "számla", count: invoices },
    { label: "határidő", count: deadlines },
    { label: "kampány", count: campaigns },
    { label: "kreatív", count: mediaAssets },
  ]);
  if (blocked) return { ok: false, error: `${blocked} Deaktiválás viszont lehetséges.` };

  await prisma.user.delete({ where: { id: userId } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "User", entityId: userId });
  revalidatePath("/beallitasok");
  return { ok: true };
}
