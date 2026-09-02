import "server-only";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP_DIR = process.cwd();
const DB_PATH = process.env.RECEPTOR_DB_PATH ?? path.join(APP_DIR, "prisma", "dev.db");
const STORAGE_ROOT = process.env.STORAGE_ROOT ?? path.join(APP_DIR, "storage");

export class BackupFailedError extends Error {}

function run(command: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new BackupFailedError(`${command} sikertelen (${code}): ${stderr.trim() || "ismeretlen hiba"}`));
    });
  });
}

export type FullBackupResult = {
  path: string;
  filename: string;
  sizeBytes: number;
  contentHash: string;
};

/**
 * Builds one on-demand, self-contained backup bundle: the database plus the
 * whole storage tree (contracts, invoices, uploaded documents, and the media
 * library) plus a manifest, as a single tar.gz.
 *
 * This is deliberately not the same file the scheduled cron backup produces
 * (deploy/backup-db.sh): that one splits DB, storage, and media into separate
 * files on separate schedules, because media is large and content-addressed
 * and re-copying it daily wastes disk. This one is for "give me everything,
 * right now" — before a risky change, before decommissioning a box, or to
 * carry a copy off-server by hand — so it always bundles the full media
 * library rather than relying on the last weekly snapshot being current.
 *
 * Uses `sqlite3 .backup` rather than copying the .db file directly: the app
 * runs WAL mode through better-sqlite3, so a plain file copy while the server
 * is live can catch the database mid-write. `.backup` is SQLite's own
 * consistent-snapshot mechanism and is safe to run against a live database.
 */
export async function createFullBackup(): Promise<FullBackupResult> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const workDir = await mkdtemp(path.join(tmpdir(), "receptor-backup-"));
  const bundleDir = path.join(workDir, `receptor-full-${timestamp}`);
  await mkdir(bundleDir, { recursive: true });

  try {
    if (!existsSync(DB_PATH)) {
      throw new BackupFailedError(`Az adatbázis nem található: ${DB_PATH}`);
    }
    await run("sqlite3", [DB_PATH, `.backup '${path.join(bundleDir, "receptor.db")}'`]);

    if (existsSync(STORAGE_ROOT)) {
      await run("cp", ["-R", STORAGE_ROOT, path.join(bundleDir, "storage")]);
    }

    const manifest = {
      createdAt: new Date().toISOString(),
      dbPath: DB_PATH,
      storagePath: existsSync(STORAGE_ROOT) ? STORAGE_ROOT : null,
      appVersion: process.env.npm_package_version ?? null,
    };
    await writeFile(path.join(bundleDir, "manifest.json"), JSON.stringify(manifest, null, 2));

    const archivePath = path.join(workDir, `receptor-full-${timestamp}.tar.gz`);
    await run("tar", ["-czf", archivePath, "-C", workDir, path.basename(bundleDir)]);

    const buffer = await readFile(archivePath);
    const contentHash = createHash("sha256").update(buffer).digest("hex");
    const { size } = await stat(archivePath);

    // Written under APP_DIR/backups, alongside what deploy/backup-db.sh
    // produces — deliberately NOT under storage/exports: the daily cron
    // backup tars up storage/ (minus media), so bundles left in there would
    // get archived into every future daily backup, compounding the exact
    // "we keep re-copying something that never needed re-copying" problem the
    // separate media schedule exists to avoid.
    const finalDir = path.join(APP_DIR, "backups", "full");
    await mkdir(finalDir, { recursive: true });
    const finalPath = path.join(finalDir, `receptor-full-${timestamp}.tar.gz`);
    await run("mv", [archivePath, finalPath]);
    await pruneOldBackups(finalDir);

    return { path: finalPath, filename: `receptor-full-${timestamp}.tar.gz`, sizeBytes: size, contentHash };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

const KEEP_COUNT = 5;

/**
 * Keeps only the most recent KEEP_COUNT on-demand bundles. This button can be
 * clicked repeatedly and each click writes a full copy of storage (media
 * included), so without a cap it is an easy way to quietly fill the disk.
 */
async function pruneOldBackups(dir: string): Promise<void> {
  const { readdir } = await import("node:fs/promises");
  const entries = (await readdir(dir)).filter((f) => f.endsWith(".tar.gz")).sort();
  const stale = entries.slice(0, Math.max(0, entries.length - KEEP_COUNT));
  await Promise.all(stale.map((f) => rm(path.join(dir, f), { force: true })));
}
