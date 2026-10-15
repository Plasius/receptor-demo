import "server-only";
import { prisma } from "@/server/db/client";
import type { SessionUser } from "@/server/auth/session";
import { writeAuditLog } from "@/server/audit/log";
import { saveFile } from "@/server/storage/adapter";
import { probeVideo } from "@/server/creative-check/ffprobe";
import { normalizeVideo } from "@/server/creative-check/transcode";
import { enqueueRenditionJob } from "@/server/signage/renditions";
import type { ActionResult } from "@/server/signage/actions";

const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "image/png",
  "image/jpeg",
  "image/webp",
]);
export const MAX_MEDIA_UPLOAD_BYTES = 200 * 1024 * 1024;
const MAX_SIZE_BYTES = MAX_MEDIA_UPLOAD_BYTES;

/**
 * Uploads an advertising creative into the media library. Called from
 * POST /api/media/upload (not a server action: see that route for why).
 *
 * Unlike the creative-check flow (server/creative-check/actions.ts), which
 * probes a file and then deletes it, this stores the file permanently — it is
 * what players download. ffprobe supplies the real dimensions/codec/fps rather
 * than trusting whatever the operator types.
 */
export async function uploadMedia(actor: SessionUser, formData: FormData): Promise<ActionResult> {
  const file = formData.get("file");
  const durationOverride = Number(formData.get("durationSec") ?? 0);

  if (!(file instanceof File)) return { ok: false, error: "Válasszon ki egy fájlt." };
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return { ok: false, error: "Csak MP4, MOV, WEBM videó vagy PNG/JPEG/WEBP kép tölthető fel." };
  }
  if (file.size > MAX_SIZE_BYTES) return { ok: false, error: "A fájl túl nagy (max. 200 MB)." };

  let buffer = Buffer.from(await file.arrayBuffer());

  let probe;
  try {
    probe = await probeVideo(buffer, file.name);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "A fájl nem elemezhető." };
  }

  const isImage = file.type.startsWith("image/");

  // Videos are made playable here rather than rejected: H.265 etc. becomes
  // H.264, an audio track is dropped (see creative-check/transcode.ts).
  let filename = file.name;
  let mimeType = file.type;
  let notice: string | undefined;
  if (!isImage) {
    try {
      const normalized = await normalizeVideo(buffer, file.name, probe);
      if (normalized.changed) {
        buffer = Buffer.from(normalized.buffer);
        probe = await probeVideo(buffer, "normalized.mp4");
        filename = file.name.replace(/\.[^.]+$/, "") + ".mp4";
        mimeType = "video/mp4";
        notice =
          normalized.changed === "transcoded"
            ? "A videót H.264-re alakítottuk át a lejátszókhoz."
            : "A videó hangsávját eltávolítottuk (a képernyők hang nélkül játszanak).";
      } else if (normalized.skipped === "ffmpeg_missing") {
        notice =
          probe.codecName === "h264"
            ? "A videó hangsávja megmaradt (a szerveren nincs ffmpeg); a képernyők némán játsszák."
            : `A videó ${probe.codecName ?? "ismeretlen"} kódolású, és a szerveren nincs ffmpeg az átalakításhoz — ellenőrizze a lejátszást.`;
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "A videó átalakítása nem sikerült." };
    }
  }

  // A still has no intrinsic duration, so the operator must say how long it
  // should occupy its slot; video duration comes from the file itself.
  const durationSec = isImage ? Math.trunc(durationOverride) : probe.durationSec;
  if (isImage && (!Number.isFinite(durationSec) || durationSec <= 0)) {
    return { ok: false, error: "Képnél adja meg a lejátszási hosszt másodpercben." };
  }

  const { storagePath, contentHash } = await saveFile("media", buffer, filename);

  // Content-addressed storage means an identical re-upload is already on disk;
  // point the operator at the existing row rather than creating a duplicate.
  const existing = await prisma.mediaAsset.findUnique({ where: { contentHash } });
  if (existing) return { ok: false, error: `Ez a fájl már fel van töltve: ${existing.filename}` };

  const asset = await prisma.mediaAsset.create({
    data: {
      filename,
      contentHash,
      mimeType,
      sizeBytes: buffer.length,
      storagePath,
      mediaType: isImage ? "image" : "video",
      durationSec,
      widthPx: probe.widthPx,
      heightPx: probe.heightPx,
      codecName: probe.codecName,
      fps: probe.fps,
      uploadedById: actor.id,
    },
  });

  await writeAuditLog({ userId: actor.id, action: "create", entityType: "MediaAsset", entityId: asset.id });
  // Smaller copies for screens below this resolution are made in the
  // background (server/signage/renditions.ts); until then screens get the master.
  await enqueueRenditionJob(asset.id);
  return { ok: true, notice };
}
