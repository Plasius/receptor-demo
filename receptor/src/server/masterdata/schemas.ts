import { z } from "zod";
import { toMinor } from "@/lib/money";
import { toDateOnly } from "@/lib/dates";

export const networkSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  description: z.string().optional().default(""),
  slotCount: z.coerce.number().int().min(1).max(64),
  slotDurationSec: z.coerce.number().int().min(1).max(3600),
  active: z.boolean(),
});

export const locationSchema = z
  .object({
    networkId: z.string().min(1, "Válasszon hálózatot."),
    name: z.string().min(1, "Kötelező mező."),
    address: z.string().optional().default(""),
    city: z.string().optional().default(""),
    note: z.string().optional().default(""),
    depositPaidMajor: z.string().optional().default(""),
    /** "__none__" (or empty) when the site isn't under a framework contract yet. */
    frameworkContractId: z.string().optional().default(""),
  })
  .transform((v) => ({
    networkId: v.networkId,
    frameworkContractId: v.frameworkContractId && v.frameworkContractId !== "__none__" ? v.frameworkContractId : null,
    name: v.name,
    address: v.address,
    city: v.city,
    note: v.note,
    depositPaidMinor: v.depositPaidMajor ? toMinor(Number(v.depositPaidMajor)) : null,
  }));

export const deviceTypeSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  description: z.string().optional().default(""),
  allowedFormats: z.string().min(1, "Adjon meg legalább egy formátumot (pl. mp4)."),
  maxDurationSecRaw: z.string().optional().default(""),
  widthMRaw: z.string().optional().default("").refine((v) => v.trim() === "" || (Number(v.replace(",", ".")) > 0 && Number(v.replace(",", ".")) < 10), "A szélesség méterben, pl. 0,705."),
  heightMRaw: z.string().optional().default("").refine((v) => v.trim() === "" || (Number(v.replace(",", ".")) > 0 && Number(v.replace(",", ".")) < 10), "A magasság méterben, pl. 1,235."),
});

/** "0,705" / "0.705" / "" → 0.705 / null */
export function metresOrNull(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  return t === "" ? null : Number(t);
}

export const deviceSchema = z
  .object({
    assetId: z.string().min(1, "Kötelező mező."),
    locationId: z.string().min(1, "Válasszon helyszínt."),
    deviceTypeId: z.string().min(1, "Válasszon eszköztípust."),
    resolutionWidth: z.coerce.number().int().min(1, "Kötelező mező."),
    resolutionHeight: z.coerce.number().int().min(1, "Kötelező mező."),
    listNumberRaw: z.string().optional().default("").refine((v) => v.trim() === "" || /^\d{1,5}$/.test(v.trim()), "A sorszám pozitív egész szám."),
    active: z.boolean(),
    // Opcionális törzsadat (a képernyőt az azonosítója és a regisztrációs kód azonosítja).
    warrantyUntilRaw: z.string().optional().default(""),
    playerIdentifier: z.string().optional().default(""),
    routerIdentifier: z.string().optional().default(""),
    simIdentifier: z.string().optional().default(""),
  })
  .transform((v) => ({
    assetId: v.assetId,
    locationId: v.locationId,
    deviceTypeId: v.deviceTypeId,
    resolutionWidth: v.resolutionWidth,
    resolutionHeight: v.resolutionHeight,
    listNumber: v.listNumberRaw.trim() ? Number(v.listNumberRaw.trim()) : null,
    active: v.active,
    warrantyUntil: v.warrantyUntilRaw ? toDateOnly(v.warrantyUntilRaw) : null,
    playerIdentifier: v.playerIdentifier || null,
    routerIdentifier: v.routerIdentifier || null,
    simIdentifier: v.simIdentifier || null,
  }));

export const clientSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  taxId: z.string().optional().default(""),
  address: z.string().optional().default(""),
  contactName: z.string().optional().default(""),
  email: z.string().email("Érvénytelen e-mail cím.").optional().or(z.literal("")).default(""),
  phone: z.string().optional().default(""),
  billingName: z.string().optional().default(""),
  isAgency: z.boolean().default(false),
});
