import "server-only";
import { prisma } from "@/server/db/client";

type AuditAction = "create" | "update" | "delete" | "login" | "login_failed" | "reveal_password" | "2fa_failed" | "mail_sent" | "alert";

type AuditParams = {
  userId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  /** Mezőnkénti régi/új érték-párok ("update", vagy pl. a belépés IP-címe); máskor elhagyható. */
  changes?: Record<string, { old: unknown; new: unknown }>;
};

function stringifyValue(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/**
 * Audit-bejegyzés írása. Változásokkal mezőnként külön sort ír, hogy a
 * régi/új érték egyértelmű maradjon; anélkül egy összegző sort.
 */
export async function writeAuditLog(params: AuditParams): Promise<void> {
  const { userId, action, entityType, entityId, changes } = params;

  if (changes && Object.keys(changes).length > 0) {
    await prisma.auditLog.createMany({
      data: Object.entries(changes).map(([field, { old, new: next }]) => ({
        userId,
        action,
        entityType,
        entityId,
        field,
        oldValue: stringifyValue(old),
        newValue: stringifyValue(next),
      })),
    });
    return;
  }

  await prisma.auditLog.create({
    data: { userId, action, entityType, entityId },
  });
}

/** Két objektum diffje — csak a ténylegesen változott mezőket adja vissza. */
export function diffFields<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): Record<string, { old: unknown; new: unknown }> {
  const changes: Record<string, { old: unknown; new: unknown }> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    const oldVal = before[key];
    const newVal = after[key];
    if (newVal === undefined) continue;
    const oldSerialized = oldVal instanceof Date ? oldVal.toISOString() : oldVal;
    const newSerialized = newVal instanceof Date ? newVal.toISOString() : newVal;
    if (oldSerialized !== newSerialized) {
      changes[key as string] = { old: oldVal, new: newVal };
    }
  }
  return changes;
}
