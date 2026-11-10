import "server-only";
import { prisma } from "@/server/db/client";
import { encryptSecret, decryptSecret } from "@/server/settings/crypto";

export const SETTING_KEYS = [
  "company.name",
  "company.taxId",
  "company.address",
  "company.email",
  "company.phone",
  "finance.defaultVatRate",
  "szamlazzhu.agentKey",
  "info.openWeatherApiKey",
  "info.bkkApiKey",
  // Anti-theft alerts (Lejátszók → Lopásvédelem)
  "alerts.offlineMinutes",
  "alerts.quietFrom",
  "alerts.quietTo",
  "alerts.recipients",
  // Offer requests from the example.com blog form (comma-separated; default sales@)
  "offerRequest.recipients",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

const ENCRYPTED_KEYS = new Set<SettingKey>(["szamlazzhu.agentKey", "info.openWeatherApiKey", "info.bkkApiKey"]);

export async function getSetting(key: SettingKey): Promise<string | null> {
  const row = await prisma.setting.findUnique({ where: { key } });
  if (!row) return null;
  return row.encrypted ? decryptSecret(row.value) : row.value;
}

export async function getSettings(): Promise<Record<string, string | null>> {
  const rows = await prisma.setting.findMany();
  const result: Record<string, string | null> = {};
  for (const row of rows) {
    // Titkosított mezők értékét sosem küldjük vissza a kliensnek — csak azt
    // jelezzük, hogy be van állítva.
    result[row.key] = row.encrypted ? "••••••••" : row.value;
  }
  return result;
}

export async function setSetting(key: SettingKey, value: string): Promise<void> {
  const encrypted = ENCRYPTED_KEYS.has(key);
  const storedValue = encrypted ? encryptSecret(value) : value;
  await prisma.setting.upsert({
    where: { key },
    update: { value: storedValue, encrypted },
    create: { key, value: storedValue, encrypted },
  });
}
