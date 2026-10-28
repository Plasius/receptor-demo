import "server-only";
import { getCurrentUser, type SessionUser } from "@/server/auth/session";
import { can, isPartnerRole, type Permission } from "@/lib/roles";

export class AuthError extends Error {}
export class ForbiddenError extends Error {}

/**
 * Server action / route-belső védelem: hiba, ha nincs bejelentkezve.
 * CMS-only: a partner portal login is refused here, so no CMS action or route
 * can be reached from a partner account even by calling it directly. The
 * portal uses requirePartnerUser (src/server/partner/access.ts) instead.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("Nincs bejelentkezve.");
  if (isPartnerRole(user.role)) throw new ForbiddenError("Partner fiókkal nem érhető el.");
  return user;
}

/** Server action / route-belső védelem: hiba, ha a felhasználónak nincs meg a jogosultsága. */
export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) {
    throw new ForbiddenError(`Nincs jogosultság: ${permission}`);
  }
  return user;
}
