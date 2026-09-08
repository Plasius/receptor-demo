"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import { describeDeleteBlockers } from "@/lib/delete-guard";
import { findConflictingBooking } from "@/server/booking/queries";
import { bookingSchema } from "@/server/booking/schemas";

export type ActionResult = { ok: true; bookingId?: string } | { ok: false; error: string };

function formToRecord(formData: FormData): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) record[key] = value;
  return record;
}

/**
 * Extracts the round-robin media list. FormData carries it as several
 * same-named "mediaSequence" fields in visual order — bookingSchema.safeParse
 * only ever sees the LAST value of a repeated key, so this list has to be
 * pulled out with getAll() before the rest of the form goes through the
 * single-value schema.
 */
function extractMediaSequence(formData: FormData): string[] {
  const raw = formData.getAll("mediaSequence").map(String).filter(Boolean);
  // De-duplicated, order preserved: the same creative twice in one rotation
  // is very likely a UI double-click, not intent, and the DB has a unique
  // constraint on (bookingId, mediaAssetId) that would otherwise reject it.
  const sequence = [...new Set(raw)];
  // The form disables submit at zero, but this is the real gate — a slot
  // with nothing to play is not a valid booking, it's an empty reservation.
  if (sequence.length === 0) throw new Error("Adjon meg legalább egy kreatívot.");
  return sequence;
}

/**
 * Replaces a booking's rotation list wholesale. Called inside the same
 * transaction as the booking create/update, so a bad media id rolls back the
 * whole save rather than leaving the booking's price/dates changed but its
 * playlist half-written.
 */
async function syncBookingMedia(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  bookingId: string,
  mediaAssetIds: string[],
): Promise<void> {
  await tx.bookingMedia.deleteMany({ where: { bookingId } });
  if (mediaAssetIds.length === 0) return;

  const found = await tx.mediaAsset.count({ where: { id: { in: mediaAssetIds } } });
  if (found !== mediaAssetIds.length) throw new Error("Egy vagy több kiválasztott kreatív már nem létezik.");

  await tx.bookingMedia.createMany({
    data: mediaAssetIds.map((mediaAssetId, position) => ({ bookingId, mediaAssetId, position })),
  });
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
      await syncBookingMedia(tx, booking.id, extractMediaSequence(formData));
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
      await syncBookingMedia(tx, id, extractMediaSequence(formData));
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

/**
 * Permanently deletes a booking.
 *
 * Distinct from cancelling: cancelling keeps the row so the history of what was
 * sold stays readable, and is the right move for a booking that ran. Deleting is
 * for one entered by mistake, so it is refused once anything downstream exists —
 * a play log means it was actually on air, a finance entry means it was billed.
 */
export async function deleteBookingAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const existing = await prisma.booking.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen foglalás." };

  const [playLogs, financeEntries] = await Promise.all([
    prisma.playLog.count({ where: { bookingId: id } }),
    prisma.financeEntry.count({ where: { bookingId: id } }),
  ]);

  const blocked = describeDeleteBlockers("foglalás", [
    { label: "lejátszási napló", count: playLogs },
    { label: "pénzügyi tétel", count: financeEntries },
  ]);
  if (blocked) return { ok: false, error: `${blocked} Lemondás viszont lehetséges.` };

  await prisma.booking.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Booking", entityId: id });
  revalidatePath("/foglaltsag");
  revalidatePath("/kampanyok");
  return { ok: true };
}
