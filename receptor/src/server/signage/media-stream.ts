import "server-only";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { NextResponse } from "next/server";

/** The fields of a MediaAsset needed to serve its bytes. */
export type StreamableAsset = {
  storagePath: string;
  mimeType: string;
  contentHash: string;
};

/**
 * Serves a stored creative over HTTP, streamed rather than buffered, with
 * Range support.
 *
 * Both the player route (bearer auth) and the operator preview route (cookie
 * auth) need identical byte-serving behaviour and differ only in who is
 * allowed through, so the transport lives here and each route keeps its own
 * authentication. Range support is not optional for either caller: a player
 * resumes interrupted downloads with it, and a browser <video> element will
 * not let the operator seek without it.
 *
 * Content is addressed by hash, so a given id's bytes never change — hence the
 * immutable cache header and the ETag being the content hash itself.
 */
/**
 * A file (or byte range) as a web stream that tolerates the client hanging
 * up. `Readable.toWeb` throws ERR_INVALID_STATE ("Controller is already
 * closed") as an uncaught exception when a player drops mid-download — common
 * on 4G — so this wraps the file stream by hand: backpressure via pause/resume,
 * and a cancel simply destroys the file stream.
 */
export function fileToWebStream(path: string, range?: { start: number; end: number }): ReadableStream<Uint8Array> {
  const file = createReadStream(path, { ...range, highWaterMark: 256 * 1024 });
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      file.on("data", (chunk) => {
        if (done) return;
        try {
          controller.enqueue(new Uint8Array(chunk as Buffer));
        } catch {
          done = true;
          file.destroy();
          return;
        }
        if ((controller.desiredSize ?? 1) <= 0) file.pause();
      });
      file.on("end", () => {
        if (done) return;
        done = true;
        try {
          controller.close();
        } catch {
          /* already closed by a cancel */
        }
      });
      file.on("error", (e) => {
        if (done) return;
        done = true;
        try {
          controller.error(e);
        } catch {
          /* already closed */
        }
      });
    },
    pull() {
      if (!done) file.resume();
    },
    cancel() {
      done = true;
      file.destroy();
    },
  });
}

export async function streamMediaAsset(req: Request, asset: StreamableAsset): Promise<NextResponse> {
  const etag = `"${asset.contentHash}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: { ETag: etag } });
  }

  let size: number;
  try {
    size = (await stat(asset.storagePath)).size;
  } catch {
    // The row exists but the file does not — a restore that missed the media
    // archive would look exactly like this, so make it loud rather than a 404.
    return NextResponse.json({ error: "Media file missing from storage." }, { status: 503 });
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": asset.mimeType,
    ETag: etag,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=31536000, immutable",
  };

  const range = req.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match) {
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const [, startRaw, endRaw] = match;
    const start = startRaw === "" ? size - Number(endRaw) : Number(startRaw);
    const end = startRaw === "" || endRaw === "" ? size - 1 : Number(endRaw);

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || end >= size) {
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }

    const stream = fileToWebStream(asset.storagePath, { start, end });
    return new NextResponse(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = fileToWebStream(asset.storagePath);
  return new NextResponse(stream, {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(size) },
  });
}
