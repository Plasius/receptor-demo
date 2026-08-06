import { z } from "zod";
import { toMinor } from "@/lib/money";

export const landlordSchema = z.object({
  name: z.string().min(1, "Kötelező mező."),
  taxId: z.string().optional().default(""),
  address: z.string().optional().default(""),
  contactName: z.string().optional().default(""),
  contactEmail: z.string().email("Érvénytelen e-mail cím.").optional().or(z.literal("")).default(""),
  contactPhone: z.string().optional().default(""),
  notes: z.string().optional().default(""),
});

export const frameworkContractSchema = z
  .object({
    landlordId: z.string().min(1, "Válasszon bérbeadót."),
    startDate: z.string().min(1, "Kötelező mező."),
    endDateRaw: z.string().optional().default(""),
    extensionNoticeLeadDays: z.coerce.number().int().min(0).default(180),
    extensionCutoffDateRaw: z.string().optional().default(""),
    defaultRentMajorRaw: z.string().optional().default(""),
    defaultPaymentTermDays: z.coerce.number().int().min(0).default(15),
    notes: z.string().optional().default(""),
  })
  .transform((data) => ({
    landlordId: data.landlordId,
    startDate: new Date(data.startDate),
    endDate: data.endDateRaw ? new Date(data.endDateRaw) : null,
    extensionNoticeLeadDays: data.extensionNoticeLeadDays,
    extensionCutoffDate: data.extensionCutoffDateRaw ? new Date(data.extensionCutoffDateRaw) : null,
    defaultRentMinor: data.defaultRentMajorRaw ? toMinor(Number(data.defaultRentMajorRaw)) : null,
    defaultPaymentTermDays: data.defaultPaymentTermDays,
    notes: data.notes || null,
  }));

export const locationAgreementSchema = z
  .object({
    locationId: z.string().min(1, "Válasszon helyszínt."),
    frameworkContractId: z.string().min(1, "Válasszon keretszerződést."),
    rentMajorRaw: z.string().optional().default(""),
    paymentMethod: z.string().optional().default(""),
    dueDayOfMonth: z.coerce.number().int().min(1).max(28).default(1),
    placementDetails: z.string().optional().default(""),
    handoverConditions: z.string().optional().default(""),
    landlordMaintenanceDuties: z.string().optional().default(""),
    validFrom: z.string().min(1, "Kötelező mező."),
    validToRaw: z.string().optional().default(""),
  })
  .transform((data) => ({
    locationId: data.locationId,
    frameworkContractId: data.frameworkContractId,
    rentMinor: data.rentMajorRaw ? toMinor(Number(data.rentMajorRaw)) : null,
    paymentMethod: data.paymentMethod || null,
    dueDayOfMonth: data.dueDayOfMonth,
    placementDetails: data.placementDetails || null,
    handoverConditions: data.handoverConditions || null,
    landlordMaintenanceDuties: data.landlordMaintenanceDuties || null,
    validFrom: new Date(data.validFrom),
    validTo: data.validToRaw ? new Date(data.validToRaw) : null,
  }));
