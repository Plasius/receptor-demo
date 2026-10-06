import "server-only";
import { readStoredFile } from "@/server/storage/adapter";
import { infoConfigSchema, type InfoConfig } from "./config";

/** The template config stored as an info screen's "file". */
export async function readInfoConfig(asset: { storagePath: string }): Promise<InfoConfig> {
  const raw = await readStoredFile(asset.storagePath);
  return infoConfigSchema.parse(JSON.parse(raw.toString("utf8")));
}
