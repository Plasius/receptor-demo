import { z } from "zod";
import { toDateOnly } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import { ADMIN_NETWORK_SENTINEL } from "@/server/finance/schemas";

export const approveExtractionSchema = z
  .object({
    documentId: z.string().min(1),
    clientId: z.string().min(1, "Válasszon ügyfelet."),
    networkId: z.string().min(1, "Válasszon hálózatot."),
    slotIndices: z
      .array(z.coerce.number().int().min(0))
      .min(1, "Válasszon legalább egy slotot."),
    startDate: z.string().min(1, "Kötelező mező."),
    endDateInclusive: z.string().min(1, "Kötelező mező."),
    mediaName: z.string().min(1, "Kötelező mező."),
    netAmountMajor: z.coerce.number().min(0),
    vatRate: z.coerce.number().int().min(0).max(100),
    invoicingSchedule: z.enum(["once", "monthly", "quarterly", "end_of_campaign"]),
  })
  .transform((data) => {
    const startDate = toDateOnly(data.startDate);
    const endDate = new Date(toDateOnly(data.endDateInclusive).getTime() + 24 * 60 * 60 * 1000);
    return {
      documentId: data.documentId,
      clientId: data.clientId,
      networkId: data.networkId,
      slotIndices: [...new Set(data.slotIndices)],
      startDate,
      endDate,
      mediaName: data.mediaName,
      netAmountMinor: toMinor(data.netAmountMajor),
      vatRate: data.vatRate,
      invoicingSchedule: data.invoicingSchedule,
    };
  })
  .refine((data) => data.endDate > data.startDate, {
    message: "A záródátum a kezdő dátum után kell legyen.",
    path: ["endDateInclusive"],
  });

export const approveCostInvoiceSchema = z
  .object({
    documentId: z.string().min(1),
    categoryId: z.string().min(1, "Válasszon kategóriát."),
    networkId: z.string().min(1, "Válasszon hálózatot, vagy jelölje Admin/központi költségnek."),
    date: z.string().min(1, "Kötelező mező."),
    description: z.string().min(1, "Kötelező mező."),
    amountMajor: z.coerce.number().min(0),
    vatRate: z.coerce.number().int().min(0).max(100),
  })
  .transform((data) => ({
    documentId: data.documentId,
    categoryId: data.categoryId,
    networkId: data.networkId === ADMIN_NETWORK_SENTINEL ? null : data.networkId,
    date: toDateOnly(data.date),
    description: data.description,
    amountMinor: toMinor(data.amountMajor),
    vatRate: data.vatRate,
  }));
