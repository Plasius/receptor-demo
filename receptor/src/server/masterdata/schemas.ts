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
});

export const deviceSchema = z
  .object({
    assetId: z.string().min(1, "Kötelező mező."),
    locationId: z.string().min(1, "Válasszon helyszínt."),
    deviceTypeId: z.string().min(1, "Válasszon eszköztípust."),
    resolutionWidth: z.coerce.number().int().min(1, "Kötelező mező."),
    resolutionHeight: z.coerce.number().int().min(1, "Kötelező mező."),
    active: z.boolean(),
    // REQ-M2-01 törzsadat-mezők — mind opcionális.
    serialNumber: z.string().optional().default(""),
    model: z.string().optional().default(""),
    installDateRaw: z.string().optional().default(""),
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
    active: v.active,
    serialNumber: v.serialNumber || null,
    model: v.model || null,
    installDate: v.installDateRaw ? toDateOnly(v.installDateRaw) : null,
    warrantyUntil: v.warrantyUntilRaw ? toDateOnly(v.warrantyUntilRaw) : null,
    playerIdentifier: v.playerIdentifier || null,
    routerIdentifier: v.routerIdentifier || null,
    simIdentifier: v.simIdentifier || null,
  }));

/// REQ-M2-02: eszközre eső beruházási tétel — vétel + telepítés + kábelezés
/// + egyéb, élettartammal. A havi écsökkenés-jobb ebből számol lineáris
/// amortizációt (src/server/finance/capex.ts).
export const deviceCapexSchema = z
  .object({
    deviceId: z.string().min(1, "Válasszon eszközt."),
    purchaseMajor: z.coerce.number().min(0),
    installationMajor: z.coerce.number().min(0).optional().default(0),
    cablingMajor: z.coerce.number().min(0).optional().default(0),
    ancillaryMajor: z.coerce.number().min(0).optional().default(0),
    usefulLifeMonths: z.coerce.number().int().min(1, "Kötelező mező."),
    purchaseDate: z.string().min(1, "Kötelező mező."),
    supplierDocumentId: z.string().optional().default(""),
    notes: z.string().optional().default(""),
  })
  .transform((v) => ({
    deviceId: v.deviceId,
    purchaseMinor: toMinor(v.purchaseMajor),
    installationMinor: toMinor(v.installationMajor),
    cablingMinor: toMinor(v.cablingMajor),
    ancillaryMinor: toMinor(v.ancillaryMajor),
    usefulLifeMonths: v.usefulLifeMonths,
    purchaseDate: toDateOnly(v.purchaseDate),
    supplierDocumentId: v.supplierDocumentId || null,
    notes: v.notes || null,
  }));

export const clientSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  taxId: z.string().optional().default(""),
  address: z.string().optional().default(""),
  contactName: z.string().optional().default(""),
  email: z.string().email("Érvénytelen e-mail cím.").optional().or(z.literal("")).default(""),
  phone: z.string().optional().default(""),
  billingName: z.string().optional().default(""),
  billingAddress: z.string().optional().default(""),
  isAgency: z.boolean().default(false),
});
