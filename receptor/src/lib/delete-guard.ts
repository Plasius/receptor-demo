/**
 * Shared wording for "this record is still referenced, so it cannot be deleted".
 *
 * Most master-data rows are referenced by something the schema protects with
 * onDelete: Restrict. Without an explicit check, Prisma throws a raw foreign-key
 * error and the operator sees a crash instead of a sentence telling them what
 * still points at the record — so every delete action counts its references
 * first and formats the refusal through here.
 *
 * Pure and dependency-free so it can be unit tested without a database.
 */

export type DeleteBlocker = {
  /** Hungarian plural noun for the referencing rows, e.g. "foglalás". */
  label: string;
  count: number;
};

/**
 * Returns the refusal message, or null when nothing blocks the delete.
 *
 * Counts are listed rather than just naming the first blocker: an operator who
 * clears one reference only to hit the next learns the real cost one round trip
 * at a time.
 */
export function describeDeleteBlockers(entityLabel: string, blockers: DeleteBlocker[]): string | null {
  const blocking = blockers.filter((b) => b.count > 0);
  if (blocking.length === 0) return null;
  const list = blocking.map((b) => `${b.count} ${b.label}`).join(", ");
  return `A(z) ${entityLabel} nem törölhető, mert még hivatkozik rá: ${list}. Előbb ezeket kell megszüntetni.`;
}
