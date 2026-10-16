/**
 * Campaign lifecycle.
 *
 * Stored (set by hand): Megrendelve → (Szerződve) or Lemondva. Direct
 * clients sign a contract after the order; agency campaigns stay Megrendelve.
 * Both play and hold their slots — the order alone is enough to air.
 *
 * Derived from the dates (never stored, so never stale): Fut while on air,
 * Archivált from the day after the end date.
 *
 * "Can these screens take a campaign in this period?" is not a status: the
 * Foglaltság → Foglaltság check answers it without saving anything.
 */

export const CAMPAIGN_STATUSES = ["ordered", "contracted", "cancelled"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** Statuses that play on screen and hold their slots (within their dates). */
export const ACTIVE_CAMPAIGN_STATUSES: string[] = ["ordered", "contracted"];

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  ordered: "Megrendelve",
  contracted: "Szerződve",
  cancelled: "Lemondva",
};

export type CampaignPhase = CampaignStatus | "running" | "archived";

export const CAMPAIGN_PHASE_LABELS: Record<CampaignPhase, string> = {
  ...CAMPAIGN_STATUS_LABELS,
  running: "Fut",
  archived: "Archivált",
};

/** What a campaign is right now: its stored status, or Fut / Archivált from its dates. */
export function campaignPhase(
  c: { status: string; startDate: Date; endDate: Date },
  now: Date = new Date(),
): CampaignPhase {
  if (c.status === "cancelled") return "cancelled";
  if (now >= c.endDate) return "archived";
  if (now >= c.startDate) return "running";
  return c.status === "contracted" ? "contracted" : "ordered";
}

/** Finished from the operator's point of view: hidden by default in lists. */
export function isFinishedPhase(phase: CampaignPhase): boolean {
  return phase === "archived" || phase === "cancelled";
}
