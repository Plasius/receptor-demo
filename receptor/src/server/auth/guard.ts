import "server-only";
import { getCurrentUser, type SessionUser } from "@/server/auth/session";
import { can, type Permission } from "@/lib/roles";

export class AuthError extends Error {}
export class ForbiddenError extends Error {}

/**
 * Server action / route-belső védelem: hiba, ha nincs bejelentkezve.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("Nincs bejelentkezve.");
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
