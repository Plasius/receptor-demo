"use server";

import { prisma } from "@/server/db/client";
import { enqueueRenditionJob } from "@/server/signage/renditions";
import { ACTIVE_CAMPAIGN_STATUSES } from "@/server/booking/queries";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog, diffFields } from "@/server/audit/log";
import { revalidateMasterData } from "@/lib/revalidate-masterdata";
import {
  networkSchema,
  locationSchema,
  deviceTypeSchema,
  deviceSchema,
  deviceCapexSchema,
  clientSchema,
} from "@/server/masterdata/schemas";
import { findCampaignBlockingSlotReduction } from "@/server/booking/queries";
import { describeDeleteBlockers } from "@/lib/delete-guard";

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
  revalidateMasterData();
  return { ok: true };
}

export async function updateNetworkAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = networkSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.network.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen hálózat." };

  if (parsed.data.slotCount < before.slotCount) {
    const blockingBooking = await findCampaignBlockingSlotReduction(prisma, id, parsed.data.slotCount);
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
  revalidateMasterData();
  return { ok: true };
}


/**
 * Deletes a network.
 *
 * A network sits at the top of the master-data tree, so almost everything can
 * block it. PlayLog is checked too even though it carries a denormalised
 * networkId: those rows are proof-of-play evidence, and losing the network they
 * name would leave a report that cannot state where a campaign ran.
 */
export async function deleteNetworkAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.network.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen hálózat." };

  const [locations, bookings, financeEntries, recurringCosts, paymentLines, playLogs] = await Promise.all([
    prisma.location.count({ where: { networkId: id } }),
    prisma.campaign.count({ where: { networkId: id } }),
    prisma.financeEntry.count({ where: { networkId: id } }),
    prisma.recurringCostTemplate.count({ where: { networkId: id } }),
    prisma.landlordPaymentLine.count({ where: { networkId: id } }),
    prisma.playLog.count({ where: { networkId: id } }),
  ]);

  const blocked = describeDeleteBlockers("hálózat", [
    { label: "helyszín", count: locations },
    { label: "kampány", count: bookings },
    { label: "pénzügyi tétel", count: financeEntries },
    { label: "ismétlődő költség", count: recurringCosts },
    { label: "bérbeadói kifizetési sor", count: paymentLines },
    { label: "lejátszási napló", count: playLogs },
  ]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.network.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Network", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

// ── Helyszín ────────────────────────────────────────────────────────────

export async function createLocationAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = locationSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const location = await prisma.location.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Location", entityId: location.id });
  revalidateMasterData();
  return { ok: true };
}

export async function updateLocationAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = locationSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.location.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen helyszín." };

  // Both foreign keys as plain scalars: Prisma's "unchecked" update input.
  await prisma.location.update({ where: { id }, data: parsed.data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Location",
    entityId: id,
    changes: diffFields(before, parsed.data),
  });
  revalidateMasterData();
  return { ok: true };
}


/**
 * Deletes a location. Its status history goes with it (schema cascade) — that
 * is a detail log of this row, meaningless on its own — but anything with
 * independent meaning blocks the delete.
 */
export async function deleteLocationAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.location.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen helyszín." };

  const [devices, financeEntries, recurringCosts, paymentLines, activeCampaigns] = await Promise.all([
    prisma.device.count({ where: { locationId: id } }),
    prisma.financeEntry.count({ where: { locationId: id } }),
    prisma.recurringCostTemplate.count({ where: { locationId: id } }),
    prisma.landlordPaymentLine.count({ where: { locationId: id } }),
    prisma.campaignScreen.count({
      where: { locationId: id, campaign: { status: { in: ACTIVE_CAMPAIGN_STATUSES }, endDate: { gt: new Date() } } },
    }),
  ]);

  const blocked = describeDeleteBlockers("helyszín", [
    { label: "eszköz", count: devices },
    { label: "pénzügyi tétel", count: financeEntries },
    { label: "ismétlődő költség", count: recurringCosts },
    { label: "bérbeadói kifizetési sor", count: paymentLines },
    { label: "futó kampány", count: activeCampaigns },
  ]);
  if (blocked) return { ok: false, error: blocked };

  // A lemondott vagy archivált kampány képernyőlistájából a helyszín egyszerűen kikerül
  // (képernyőn már nem fut); a lejátszási bizonyíték eszközhöz kötött, megmarad.
  await prisma.$transaction([
    prisma.campaignScreen.deleteMany({ where: { locationId: id } }),
    prisma.location.delete({ where: { id } }),
  ]);
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Location", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

// ── Eszköztípus ─────────────────────────────────────────────────────────

export async function createDeviceTypeAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceTypeSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const existing = await prisma.deviceType.findUnique({ where: { name: parsed.data.name } });
  if (existing) return { ok: false, error: "Már létezik ilyen nevű eszköztípus." };

  const { maxDurationSecRaw, ...rest } = parsed.data;
  const deviceType = await prisma.deviceType.create({
    data: { ...rest, maxDurationSec: maxDurationSecRaw ? Number(maxDurationSecRaw) : null },
  });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "DeviceType", entityId: deviceType.id });
  revalidateMasterData();
  return { ok: true };
}


export async function updateDeviceTypeAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceTypeSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.deviceType.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen eszköztípus." };

  const duplicate = await prisma.deviceType.findUnique({ where: { name: parsed.data.name } });
  if (duplicate && duplicate.id !== id) return { ok: false, error: "Már létezik ilyen nevű eszköztípus." };

  const { maxDurationSecRaw, ...rest } = parsed.data;
  const data = { ...rest, maxDurationSec: maxDurationSecRaw ? Number(maxDurationSecRaw) : null };
  await prisma.deviceType.update({ where: { id }, data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "DeviceType",
    entityId: id,
    changes: diffFields(before, data),
  });
  revalidateMasterData();
  return { ok: true };
}

export async function deleteDeviceTypeAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.deviceType.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen eszköztípus." };

  const devices = await prisma.device.count({ where: { deviceTypeId: id } });
  const blocked = describeDeleteBlockers("eszköztípus", [{ label: "eszköz", count: devices }]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.deviceType.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "DeviceType", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

// ── Eszköz ──────────────────────────────────────────────────────────────

export async function createDeviceAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const existing = await prisma.device.findUnique({ where: { assetId: parsed.data.assetId } });
  if (existing) return { ok: false, error: "Már létezik eszköz ezzel az azonosítóval." };

  const device = await prisma.device.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Device", entityId: device.id });
  // A new screen size needs its own renditions before the screen plays.
  await enqueueRenditionJob();
  revalidateMasterData();
  return { ok: true };
}

export async function updateDeviceAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceSchema.safeParse(formToRecord(formData, ["active"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.device.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen eszköz." };

  // Same XOR'd update-input quirk as Location: locationId/deviceTypeId only
  // exist on the "unchecked" shape, so they have to move to nested connects.
  const { locationId, deviceTypeId, ...rest } = parsed.data;
  await prisma.device.update({
    where: { id },
    data: { ...rest, location: { connect: { id: locationId } }, deviceType: { connect: { id: deviceTypeId } } },
  });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Device",
    entityId: id,
    changes: diffFields(before, parsed.data),
  });
  if (before.resolutionWidth !== rest.resolutionWidth || before.resolutionHeight !== rest.resolutionHeight) {
    await enqueueRenditionJob();
  }
  revalidateMasterData();
  return { ok: true };
}

/**
 * Deletes a screen. Its CAPEX rows cascade with it, but play logs do not:
 * PlayLog.device is Restrict precisely so that deleting a screen cannot destroy
 * the evidence it produced (FM-30). Without this check that arrives as a raw
 * foreign-key crash instead of an explanation.
 */
export async function deleteDeviceAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.device.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen eszköz." };

  const playLogs = await prisma.playLog.count({ where: { deviceId: id } });
  const blocked = describeDeleteBlockers("eszköz", [{ label: "lejátszási napló", count: playLogs }]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.device.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Device", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

// ── Eszköz-beruházás (CAPEX) ───────────────────────────────────────────

export async function createDeviceCapexAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceCapexSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const capex = await prisma.deviceCapex.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "DeviceCapex", entityId: capex.id });
  revalidateMasterData();
  return { ok: true };
}

export async function updateDeviceCapexAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = deviceCapexSchema.safeParse(formToRecord(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const before = await prisma.deviceCapex.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "Nincs ilyen beruházási tétel." };

  await prisma.deviceCapex.update({ where: { id }, data: parsed.data });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "DeviceCapex",
    entityId: id,
    changes: diffFields(before, parsed.data),
  });
  revalidateMasterData();
  return { ok: true };
}

export async function deleteDeviceCapexAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.deviceCapex.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen beruházási tétel." };

  await prisma.deviceCapex.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "DeviceCapex", entityId: id });
  revalidateMasterData();
  return { ok: true };
}

// ── Ügyfél ──────────────────────────────────────────────────────────────

export async function createClientAction(formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = clientSchema.safeParse(formToRecord(formData, ["isAgency"]));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Érvénytelen adat." };

  const client = await prisma.client.create({ data: parsed.data });
  await writeAuditLog({ userId: actor.id, action: "create", entityType: "Client", entityId: client.id });
  revalidateMasterData();
  return { ok: true };
}

export async function updateClientAction(id: string, formData: FormData): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const parsed = clientSchema.safeParse(formToRecord(formData, ["isAgency"]));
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
  revalidateMasterData();
  return { ok: true };
}

export async function deleteClientAction(id: string): Promise<ActionResult> {
  const actor = await requirePermission("manageMasterData");
  const existing = await prisma.client.findUnique({ where: { id } });
  if (!existing) return { ok: false, error: "Nincs ilyen ügyfél." };

  const [campaigns, financeEntries, invoices] = await Promise.all([
    prisma.campaign.count({ where: { clientId: id } }),
    prisma.financeEntry.count({ where: { clientId: id } }),
    prisma.invoice.count({ where: { clientId: id } }),
  ]);

  const blocked = describeDeleteBlockers("ügyfél", [
    { label: "kampány", count: campaigns },
    { label: "pénzügyi tétel", count: financeEntries },
    { label: "számla", count: invoices },
  ]);
  if (blocked) return { ok: false, error: blocked };

  await prisma.client.delete({ where: { id } });
  await writeAuditLog({ userId: actor.id, action: "delete", entityType: "Client", entityId: id });
  revalidateMasterData();
  return { ok: true };
}
