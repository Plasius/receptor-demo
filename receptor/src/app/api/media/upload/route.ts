import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { AuthError, requirePermission } from "@/server/auth/guard";
import { MAX_MEDIA_UPLOAD_BYTES, uploadMedia } from "@/server/signage/media-upload";

/**
 * POST /api/media/upload — multipart: `file`, optional `durationSec` (images).
 *
 * A route handler rather than a server action on purpose: Next buffers a
 * server action's whole body before any code runs, so a 200 MB action limit
 * would let anyone, signed in or not, make the server hold 200 MB per
 * request. Here the session and permission are checked first and the body is
 * only read for an operator allowed to upload; server actions stay at ~20 MB.
 */
export async function POST(req: Request) {
  let actor;
  try {
    actor = await requirePermission("manageMasterData");
  } catch (e) {
    const status = e instanceof AuthError ? 401 : 403;
    return NextResponse.json({ ok: false, error: "Nincs jogosultság." }, { status });
  }

  // Same-origin only, as Next enforces for server actions (the session cookie
  // is SameSite=Lax already; this also covers same-site subdomains).
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) {
    return NextResponse.json({ ok: false, error: "Érvénytelen kérés." }, { status: 403 });
  }

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_MEDIA_UPLOAD_BYTES + 1024 * 1024) {
    return NextResponse.json({ ok: false, error: "A fájl túl nagy (max. 200 MB)." }, { status: 413 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Hibás feltöltés." }, { status: 400 });
  }

  const result = await uploadMedia(actor, formData);
  if (result.ok) revalidatePath("/mediatar");
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
