"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { CAMPAIGN_STATUSES } from "@/server/extraction/schemas";

export type ActionResult = { ok: true } | { ok: false; error: string };

export async function updateCampaignStatusAction(campaignId: string, status: string): Promise<ActionResult> {
  const actor = await requirePermission("manageCampaigns");
  if (!(CAMPAIGN_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: "Érvénytelen státusz." };
  }

  const before = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!before) return { ok: false, error: "Nincs ilyen kampány." };

  await prisma.campaign.update({ where: { id: campaignId }, data: { status } });
  await writeAuditLog({
    userId: actor.id,
    action: "update",
    entityType: "Campaign",
    entityId: campaignId,
    changes: { status: { old: before.status, new: status } },
  });

  revalidatePath("/kampanyok");
  return { ok: true };
}
