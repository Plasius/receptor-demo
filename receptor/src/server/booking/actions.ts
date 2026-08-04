"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import { findConflictingBooking } from "@/server/booking/queries";
import { bookingSchema } from "@/server/booking/schemas";

export type ActionResult = { ok: true; bookingId?: string } | { ok: false; error: string };

function formToRecord(formData: FormData): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) record[key] = value;
  return record;
}

export async function createBookingAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const parsed = bookingSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  const data = parsed.data;

  try {
    const bookingId = await prisma.$transaction(async (tx) => {
      const network = await tx.network.findUnique({ where: { id: data.networkId } });
      if (!network) throw new Error("Nincs ilyen hálózat.");
      if (data.slotIndex >= network.slotCount) {
        throw new Error(`Érvénytelen slot: a hálózaton csak ${network.slotCount} slot van.`);
      }
      if (data.status !== "cancelled") {
        const conflict = await findConflictingBooking(tx, {
          networkId: data.networkId,
          slotIndex: data.slotIndex,
          startDate: data.startDate,
          endDate: data.endDate,
        });
        if (conflict) {
          throw new Error(
            `Ütközés: a(z) ${data.slotIndex + 1}. slot ebben az időszakban már foglalt (${conflict.client.name}, ${conflict.mediaName}).`,
          );
        }
      }
      const booking = await tx.booking.create({
        data: { ...data, createdById: actor.id },
      });
      return booking.id;
    });

    await writeAuditLog({ userId: actor.id, action: "create", entityType: "Booking", entityId: bookingId });
    revalidatePath("/foglaltsag");
    revalidatePath("/dashboard");
    return { ok: true, bookingId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba." };
  }
}

export async function updateBookingAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const parsed = bookingSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  const data = parsed.data;

  try {
    // A writeAuditLog a felső szintű `prisma` klienst használja, nem a `tx`-et —
    // ha ez a tranzakción belülről futna, ugyanazon a (better-sqlite3 esetén
    // egyetlen, szinkron) kapcsolaton torlódna a még nyitott tranzakcióval, és
    // a commit az interaktív tranzakció időkorlátján (5s) elbukna. Ezért a
    // diffhez szükséges "before" állapotot a tranzakción belül olvassuk ki, de
    // magát a naplózást csak a sikeres commit UTÁN végezzük.
    const before = await prisma.$transaction(async (tx) => {
      const existing = await tx.booking.findUnique({ where: { id } });
      if (!existing) throw new Error("Nincs ilyen foglalás.");

      const network = await tx.network.findUnique({ where: { id: data.networkId } });
      if (!network) throw new Error("Nincs ilyen hálózat.");
      if (data.slotIndex >= network.slotCount) {
        throw new Error(`Érvénytelen slot: a hálózaton csak ${network.slotCount} slot van.`);
      }
      if (data.status !== "cancelled") {
        const conflict = await findConflictingBooking(tx, {
          networkId: data.networkId,
          slotIndex: data.slotIndex,
          startDate: data.startDate,
          endDate: data.endDate,
          excludeBookingId: id,
        });
        if (conflict) {
          throw new Error(
            `Ütközés: a(z) ${data.slotIndex + 1}. slot ebben az időszakban már foglalt (${conflict.client.name}, ${conflict.mediaName}).`,
          );
        }
      }

      await tx.booking.update({ where: { id }, data });
      return existing;
    });

    await writeAuditLog({
      userId: actor.id,
      action: "update",
      entityType: "Booking",
      entityId: id,
      changes: diffFields(before, data),
    });

    revalidatePath("/foglaltsag");
    revalidatePath("/dashboard");
    return { ok: true, bookingId: id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba." };
  }
}

export async function cancelBookingAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const before = await prisma.booking.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen foglalás." };

  await prisma.booking.update({ where: { id }, data: { status: "cancelled" } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Booking",
    entityId: id,
    changes: { status: { old: before.status, new: "cancelled" } },
  });

  revalidatePath("/foglaltsag");
  revalidatePath("/dashboard");
  return { ok: true };
}
