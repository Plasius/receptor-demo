"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import {
  networkSchema,
  locationSchema,
  deviceTypeSchema,
  clientSchema,
} from "@/server/masterdata/schemas";

export type ActionResult = { ok: true } | { ok: false; error: string };

/**
 * FormData → sima objektum. A `checkboxFields`-ben felsorolt mezőket explicit
 * boolean-ná alakítja a jelenlétük alapján — a natív HTML checkbox/Switch
 * ugyanis egyáltalán nem küld mezőt, ha ki van kapcsolva, így "üres" és
 * "hamis" a formData szintjén megkülönböztethetetlen lenne enélkül.
 */
function formToRecord(formData: FormData, checkboxFields: string[] = []): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) {
    record[key] = value;
  }
  for (const field of checkboxFields) {
    record[field] = formData.has(field);
  }
  return record;
}

// ── Hálózat ─────────────────────────────────────────────────────────────

export async function createNetworkAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = networkSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const existing = await prisma.network.findUnique({ where: { name: parsed.data.name } });
  if (existing) return { ok: false, error: "Már létezik hálózat ezzel a névvel." };

  const network = await prisma.network.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Network", entityId: network.id });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

export async function updateNetworkAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = networkSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.network.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen hálózat." };

  if (parsed.data.slotCount < before.slotCount) {
    const blockingBooking = await prisma.booking.findFirst({
      where: {
        networkId: id,
        slotIndex: { gte: parsed.data.slotCount },
        status: { not: "cancelled" },
        endDate: { gt: new Date() },
      },
      include: { client: true },
      orderBy: { slotIndex: "desc" },
    });
    if (blockingBooking) {
      return {
        ok: false,
        error: `A slot-szám nem csökkenthető ${parsed.data.slotCount}-ra: a(z) ${blockingBooking.slotIndex + 1}. sloton még aktív foglalás van (${blockingBooking.client.name}, ${blockingBooking.mediaName}).`,
      };
    }
  }

  await prisma.network.update({ where: { id }, data: parsed.data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Network",
    entityId: id,
    changes: diffFields(before, parsed.data),
  });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

// ── Helyszín ────────────────────────────────────────────────────────────

export async function createLocationAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = locationSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const location = await prisma.location.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Location", entityId: location.id });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

export async function updateLocationAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = locationSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.location.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen helyszín." };

  await prisma.location.update({ where: { id }, data: parsed.data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Location",
    entityId: id,
    changes: diffFields(before, parsed.data),
  });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

export async function setLocationDeviceCountAction(
  locationId: string,
  deviceTypeId: string,
  quantity: number,
): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  if (quantity < 0) return { ok: false, error: "A darabszám nem lehet negatív." };

  await prisma.locationDeviceCount.upsert({
    where: { locationId_deviceTypeId: { locationId, deviceTypeId } },
    update: { quantity },
    create: { locationId, deviceTypeId, quantity },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "LocationDeviceCount",
    entityId: `${locationId}:${deviceTypeId}`,
    changes: { quantity: { old: null, new: quantity } },
  });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

// ── Eszköztípus ─────────────────────────────────────────────────────────

export async function createDeviceTypeAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceTypeSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const existing = await prisma.deviceType.findUnique({ where: { name: parsed.data.name } });
  if (existing) return { ok: false, error: "Már létezik ilyen nevű eszköztípus." };

  const deviceType = await prisma.deviceType.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "DeviceType", entityId: deviceType.id });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

// ── Ügyfél ──────────────────────────────────────────────────────────────

export async function createClientAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = clientSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const client = await prisma.client.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Client", entityId: client.id });
  revalidatePath("/torzsadatok");
  return { ok: true };
}

export async function updateClientAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = clientSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.client.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen ügyfél." };

  await prisma.client.update({ where: { id }, data: parsed.data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Client",
    entityId: id,
    changes: diffFields(before, parsed.data),
  });
  revalidatePath("/torzsadatok");
  return { ok: true };
}
