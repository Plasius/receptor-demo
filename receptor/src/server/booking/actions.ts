"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission, requireUser } from "@/server/auth/guard";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import { getScreenAvailability, writeCampaignScreens, type ScreenAvailability } from "@/server/booking/queries";
import { monthRange, toDateOnly } from "@/lib/dates";
import { refreshMonthInvoice } from "@/server/invoicing/issue";
import { bookingSchema } from "@/server/booking/schemas";
import { campaignDeleteBlockedMessage } from "@/server/campaign/queries";

/** `warning`: saved, but something needs a human (e.g. an issued invoice needs a corrective one). */
export type ActionResult = { ok: true; bookingId?: string; warning?: string | null } | { ok: false; error: string };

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

/** Selected screens — several same-named "locationIds" fields, so read with getAll() like mediaSequence. */
function extractLocationIds(formData: FormData): string[] {
  return [...new Set(formData.getAll("locationIds").map(String).filter(Boolean))];
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Replaces a campaign's rotation list wholesale. Called inside the same
 * transaction as the create/update, so a bad media id rolls back the whole
 * save rather than leaving the price/dates changed but the playlist half-written.
 */
async function syncCampaignMedia(tx: Tx, campaignId: string, mediaAssetIds: string[]): Promise<void> {
  await tx.campaignMedia.deleteMany({ where: { campaignId } });
  if (mediaAssetIds.length === 0) return;

  const found = await tx.mediaAsset.count({ where: { id: { in: mediaAssetIds } } });
  if (found !== mediaAssetIds.length) throw new Error("Egy vagy több kiválasztott kreatív már nem létezik.");

  await tx.campaignMedia.createMany({
    data: mediaAssetIds.map((mediaAssetId, position) => ({ campaignId, mediaAssetId, position })),
  });
}

/** Keeps this month's invoice in step after a change; returns a warning when it is already issued. */
async function refreshCurrentMonthInvoice(campaignId: string): Promise<string | null> {
  const now = new Date();
  const { start, end } = monthRange(now.getUTCFullYear(), now.getUTCMonth());
  return (await refreshMonthInvoice(campaignId, start, end)).warning;
}

function revalidateCampaignPages() {
  revalidatePath("/kampanyok");
  revalidatePath("/kampanyok");
  revalidatePath("/dashboard");
}

/**
 * Creates a campaign — which is its booking: screens, period, creatives and
 * monthly fee in one step. It starts awaiting a second person's approval,
 * which gates invoicing, not playout.
 */
export async function createBookingAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const parsed = bookingSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };
  const data = parsed.data;

  try {
    const campaignId = await prisma.$transaction(async (tx) => {
      const network = await tx.network.findUnique({ where: { id: data.networkId } });
      if (!network) throw new Error("Nincs ilyen hálózat.");
      const campaign = await tx.campaign.create({ data: { ...data, createdById: actor.id } });
      await writeCampaignScreens(tx, campaign, extractLocationIds(formData));
      await syncCampaignMedia(tx, campaign.id, extractMediaSequence(formData));
      return campaign.id;
    });

    await writeAuditLog({ userId: actor.id, action: "create", entityType: "Campaign", entityId: campaignId });
    revalidateCampaignPages();
    return { ok: true, bookingId: campaignId };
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
      const existing = await tx.campaign.findUnique({ where: { id } });
      if (!existing) throw new Error("Nincs ilyen kampány.");

      const network = await tx.network.findUnique({ where: { id: data.networkId } });
      if (!network) throw new Error("Nincs ilyen hálózat.");

      // Status picked in the form: record or clear the cancellation day (it bounds billing).
      const cancelledAt =
        data.status === "cancelled" ? (existing.status === "cancelled" ? existing.cancelledAt : new Date()) : null;
      const updated = await tx.campaign.update({ where: { id }, data: { ...data, cancelledAt } });
      await writeCampaignScreens(tx, updated, extractLocationIds(formData));
      await syncCampaignMedia(tx, id, extractMediaSequence(formData));
      return existing;
    });

    await writeAuditLog({
      userId: actor.id,
      action: "update",
      entityType: "Campaign",
      entityId: id,
      changes: diffFields(before, data),
    });
    const warning = await refreshCurrentMonthInvoice(id);
    revalidateCampaignPages();
    return { ok: true, bookingId: id, warning };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba." };
  }
}

export async function cancelBookingAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const before = await prisma.campaign.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen kampány." };

  if (before.status === "cancelled") return { ok: true };
  await prisma.campaign.update({ where: { id }, data: { status: "cancelled", cancelledAt: new Date() } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: id,
    changes: { status: { old: before.status, new: "cancelled" } },
  });
  // The month is billed in advance; cancelling lowers it to the days already run.
  const warning = await refreshCurrentMonthInvoice(id);
  revalidateCampaignPages();
  return { ok: true, warning };
}

/**
 * Permanently deletes a campaign.
 *
 * Distinct from cancelling or closing, which keep the row so the history of
 * what was sold stays readable. Deleting is for one entered by mistake, so it
 * is refused once anything downstream exists — a play log means it was on
 * air, an invoice or finance entry means it was billed.
 */
export async function deleteBookingAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageBookings");
  const existing = await prisma.campaign.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen kampány." };

  const [invoices, playLogs, financeEntries] = await Promise.all([
    prisma.invoice.count({ where: { campaignId: id } }),
    prisma.playLog.count({ where: { campaignId: id } }),
    prisma.financeEntry.count({ where: { campaignId: id } }),
  ]);

  const blocked = campaignDeleteBlockedMessage(existing.status, { invoices, financeEntries, playLogs });
  if (blocked) return { ok: false, error: blocked };

  await prisma.campaign.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Campaign", entityId: id });
  revalidateCampaignPages();
  return { ok: true };
}

export type AvailabilityResult = { ok: true; screens: ScreenAvailability[] } | { ok: false; error: string };

/**
 * Per-screen availability for the booking form's screen picker. Called when the
 * dates change (on demand, never polled). `endDateInclusive` follows the form's
 * inclusive end date; `excludeCampaignId` makes the edited campaign's own slots free.
 */
export async function getScreenAvailabilityAction(
  networkId: string,
  startDate: string,
  endDateInclusive: string,
  excludeCampaignId?: string,
): Promise<AvailabilityResult> {
  // Read-only: anyone signed in may check free slots (Szabad helyek ellenőrzése).
  await requireUser();
  if (!startDate || !endDateInclusive) return { ok: false, error: "Adja meg az időszakot." };
  const start = toDateOnly(startDate);
  const end = new Date(toDateOnly(endDateInclusive).getTime() + 24 * 60 * 60 * 1000);
  if (!(end > start)) return { ok: false, error: "A záródátum a kezdő dátum után kell legyen." };
  return { ok: true, screens: await getScreenAvailability(prisma, networkId, start, end, { excludeCampaignId }) };
}
