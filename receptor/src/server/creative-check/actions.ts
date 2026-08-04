"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { probeVideo } from "./ffprobe";
import { checkVideoAgainstNetwork } from "./check";

export type CreativeCheckActionResult =
  | { ok: true; passed: boolean; issues: string[] }
  | { ok: false; error: string };

const ALLOWED_MIME_TYPES = new Set(["video/mp4", "video/quicktime", "video/x-msvideo", "video/webm"]);
const MAX_SIZE_BYTES = 200 * 1024 * 1024;

/**
 * Kreatív (videó) ellenőrzés egy foglaláshoz. A fájlt SOSEM tároljuk — csak
 * egy ideiglenes fájlba írjuk az ffprobe elemzéséhez, majd a hívás végén
 * (a probeVideo `finally` ágában) törlődik. Csak az ellenőrzés kimenete
 * (pass/fail + részletek) kerül a Booking rekordra.
 */
export async function checkCreativeAction(formData: FormData): Promise<CreativeCheckActionResult> {
  const actor = await requirePermission("manageBookings");
  const bookingId = String(formData.get("bookingId") ?? "");
  const file = formData.get("file");

  if (!bookingId) return { ok: false, error: "Hiányzó foglalás-azonosító." };
  if (!(file instanceof File)) return { ok: false, error: "Válasszon ki egy videófájlt." };
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return { ok: false, error: "Csak MP4, MOV, AVI vagy WEBM fájl ellenőrizhető." };
  }
  if (file.size > MAX_SIZE_BYTES) {
    return { ok: false, error: "A fájl túl nagy (max. 200 MB)." };
  }

  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!booking) return { ok: false, error: "Nincs ilyen foglalás." };

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const probe = await probeVideo(buffer, file.name);
    const result = await checkVideoAgainstNetwork(booking.networkId, probe);

    await prisma.booking.update({
      where: { id: bookingId },
      data: {
        creativeCheckStatus: result.passed ? "passed" : "failed",
        creativeCheckDetails: JSON.stringify(result),
        creativeCheckedAt: new Date(),
      },
    });

    await writeAuditLog({
      userId: actor.id,
      action: "update",
      entityType: "Booking",
      entityId: bookingId,
      changes: { creativeCheckStatus: { old: booking.creativeCheckStatus, new: result.passed ? "passed" : "failed" } },
    });

    revalidatePath("/foglaltsag");
    return { ok: true, passed: result.passed, issues: result.issues };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Ismeretlen hiba a videó elemzése közben." };
  }
}
