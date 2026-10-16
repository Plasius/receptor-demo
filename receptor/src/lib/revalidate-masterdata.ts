import "server-only";
import { revalidatePath } from "next/cache";

/**
 * Master data lives across a few routes as tabs (split from the original
 * /torzsadatok, then folded back together differently) — Eszközök and
 * Eszköztípusok on /lejatszok, Bérbeadók and Hálózatok on /helyszinek,
 * Ügyfelek on its own /ugyfelek. A single mutation can affect more than one tab at
 * once (a new device changes both the Eszközök tab and the Hálózatok tab's
 * summary), so this stays one call site rather than every action having to
 * know exactly which tabs it affects. Revalidating a few extra paths is
 * cheap — an in-memory cache tag, not a re-render.
 */
export function revalidateMasterData(): void {
  for (const path of ["/helyszinek", "/lejatszok", "/kampanyok", "/ugyfelek"]) {
    revalidatePath(path);
  }
}
