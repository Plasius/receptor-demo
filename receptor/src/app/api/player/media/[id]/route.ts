import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { authenticateDevice } from "@/server/signage/player-auth";

/**
 * GET /api/player/media/[id]
 *
 * Serves a creative from local disk. Streamed rather than buffered, and with
 * Range support, so a player can resume an interrupted download and seek
 * within a video without the server holding the whole file in memory.
 *
 * Content is addressed by hash, so a given id's bytes never change — hence the
 * immutable cache header and the ETag being the content hash itself.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateDevice(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const asset = await prisma.mediaAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ error: "Unknown media asset." }, { status: 404 });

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

    const stream = Readable.toWeb(createReadStream(asset.storagePath, { start, end })) as ReadableStream;
    return new NextResponse(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(asset.storagePath)) as ReadableStream;
  return new NextResponse(stream, {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(size) },
  });
}
