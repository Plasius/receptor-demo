import "server-only";
import { revalidatePath } from "next/cache";

/**
 * Master data lives across several routes (some split from the original
 * /torzsadatok, some folded together again since — Eszközök is a tab on
 * /lejatszok, Bérbeadók on /helyszinek, Ügyfelek on /kampanyok). A single
 * mutation can affect more than one of them at once (a new device changes
 * both the Eszközök tab and the network summary on /halozatok), so this
 * stays one call site rather than every action having to know exactly which
 * routes it affects. Revalidating a few extra paths is cheap — an in-memory
 * cache tag, not a re-render.
 */
export function revalidateMasterData(): void {
  for (const path of ["/halozatok", "/helyszinek", "/eszkoztipusok", "/lejatszok", "/kampanyok"]) {
    revalidatePath(path);
  }
}
