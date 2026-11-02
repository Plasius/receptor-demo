import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const STORAGE_ROOT = process.env.STORAGE_ROOT ?? path.join(process.cwd(), "storage");

function contentHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Fájl mentése a lokális tárolóba, tartalom-hash alapú almappával, hogy
 * ugyanaz a fájl kétszer feltöltve ugyanoda kerüljön (deduplikáció a
 * hívó felelőssége a contentHash összevetésével).
 */
export async function saveFile(
  subdir: "documents" | "invoices" | "contracts" | "exports" | "media" | "logos" | "proof-photos",
  buffer: Buffer,
  originalFilename: string,
): Promise<{ storagePath: string; contentHash: string }> {
  const hash = contentHash(buffer);
  const ext = path.extname(originalFilename) || "";
  const dir = path.join(STORAGE_ROOT, subdir);
  await mkdir(dir, { recursive: true });
  const filename = `${hash}${ext}`;
  const storagePath = path.join(dir, filename);
  await writeFile(storagePath, buffer);
  return { storagePath, contentHash: hash };
}

export async function readStoredFile(storagePath: string): Promise<Buffer> {
  return readFile(storagePath);
}

/** Egyedi ideiglenes fájlnév generálása (pl. letöltött számla-PDF-hez). */
export function randomFilename(ext: string): string {
  return `${randomUUID()}${ext}`;
}
