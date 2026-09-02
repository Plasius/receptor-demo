import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { requirePermission } from "@/server/auth/guard";
import { writeAuditLog } from "@/server/audit/log";
import { createFullBackup, BackupFailedError } from "@/server/backup/service";

/**
 * GET /api/backup/full
 *
 * On-demand full backup (database + storage, including the media library) as
 * one downloadable tar.gz. Same permission as the rest of the settings page,
 * since this is an operational action, not routine data access, and reads
 * everything the app has stored.
 *
 * Read-only and safe to run any time: it never touches the live database or
 * files, only copies them. There is deliberately no matching upload/restore
 * endpoint — restoring means overwriting the database a running server has
 * open, which needs the app stopped first and is handled by
 * deploy/restore.sh on the server, not a web request.
 */
export async function GET() {
  const actor = await requirePermission("manageSettings");

  try {
    const backup = await createFullBackup();
    await writeAuditLog({ userId: actor.id, action: "create", entityType: "Backup", entityId: backup.filename });

    const stream = Readable.toWeb(createReadStream(backup.path)) as ReadableStream;
    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${backup.filename}"`,
        "Content-Length": String(backup.sizeBytes),
        "X-Content-Sha256": backup.contentHash,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof BackupFailedError) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
    throw e;
  }
}
