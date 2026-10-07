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
    defaultRentMajorRaw: z.string().optional().default(""),
    defaultPaymentTermDays: z.coerce.number().int().min(0).default(15),
    notes: z.string().optional().default(""),
  })
  .transform((data) => ({
    landlordId: data.landlordId,
    startDate: new Date(data.startDate),
    endDate: data.endDateRaw ? new Date(data.endDateRaw) : null,
    defaultRentMinor: data.defaultRentMajorRaw ? toMinor(Number(data.defaultRentMajorRaw)) : null,
    defaultPaymentTermDays: data.defaultPaymentTermDays,
    notes: data.notes || null,
  }));
