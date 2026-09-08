import "server-only";
import { revalidatePath } from "next/cache";

/**
 * Master data used to live on one tabbed page (/torzsadatok), so one
 * revalidatePath call covered every section. Now each former tab is its own
 * route, and a single mutation (e.g. creating a device) can affect data shown
 * on more than one of them (a new device changes both /eszkozok and the
 * network summary on /halozatok). Revalidating all six is cheap — it's an
 * in-memory cache tag, not a re-render — so this stays one call site instead
 * of every action having to know exactly which of the six routes it affects.
 */
export function revalidateMasterData(): void {
  for (const path of ["/halozatok", "/helyszinek", "/berbeadok", "/eszkoztipusok", "/eszkozok", "/ugyfelek"]) {
    revalidatePath(path);
  }
}
