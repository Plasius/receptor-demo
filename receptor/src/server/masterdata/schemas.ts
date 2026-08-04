import { z } from "zod";

export const networkSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  description: z.string().optional().default(""),
  slotCount: z.coerce.number().int().min(1).max(64),
  slotDurationSec: z.coerce.number().int().min(1).max(3600),
  active: z.boolean(),
});

export const locationSchema = z.object({
  networkId: z.string().min(1, "Válasszon hálózatot."),
  name: z.string().min(1, "Kötelező mező."),
  address: z.string().optional().default(""),
  city: z.string().optional().default(""),
  note: z.string().optional().default(""),
  active: z.boolean(),
});

export const deviceTypeSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  description: z.string().optional().default(""),
  allowedFormats: z.string().min(1, "Adjon meg legalább egy formátumot (pl. mp4)."),
  maxDurationSecRaw: z.string().optional().default(""),
});

export const deviceSchema = z.object({
  assetId: z.string().min(1, "Kötelező mező."),
  locationId: z.string().min(1, "Válasszon helyszínt."),
  deviceTypeId: z.string().min(1, "Válasszon eszköztípust."),
  resolutionWidth: z.coerce.number().int().min(1, "Kötelező mező."),
  resolutionHeight: z.coerce.number().int().min(1, "Kötelező mező."),
  active: z.boolean(),
});

export const clientSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  taxId: z.string().optional().default(""),
  address: z.string().optional().default(""),
  contactName: z.string().optional().default(""),
  email: z.string().email("Érvénytelen e-mail cím.").optional().or(z.literal("")).default(""),
  phone: z.string().optional().default(""),
  billingName: z.string().optional().default(""),
  billingAddress: z.string().optional().default(""),
});
