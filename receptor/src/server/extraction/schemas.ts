import { z } from "zod";
import { toDateOnly } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import { ADMIN_NETWORK_SENTINEL } from "@/server/finance/schemas";

/** Kampány (= foglalás) státuszai. Az első kettő játszik és foglal slotot. */
export { CAMPAIGN_STATUSES } from "@/lib/campaign-status";
import { CAMPAIGN_STATUSES } from "@/lib/campaign-status";

const campaignSegmentSchema = z
  .object({
    networkId: z.string().min(1, "Válasszon hálózatot."),
    /** Spots per loop on each screen; each becomes its own booking with an auto-assigned slot per screen. */
    spots: z.coerce.number().int().min(1, "Legalább egy spot kell."),
    /** Screens to book; omitted/empty means every (non-closed) screen of the network. */
    locationIds: z.array(z.string()).optional().default([]),
    startDate: z.string().min(1, "Kötelező mező."),
    endDateInclusive: z.string().min(1, "Kötelező mező."),
    /** A szegmens (hálózat) HAVI díja összesen — a spotok (foglalások) között egyenlően osztva. */
    priceMajor: z.coerce.number().min(0),
  })
  .transform((seg) => {
    const startDate = toDateOnly(seg.startDate);
    const endDate = new Date(toDateOnly(seg.endDateInclusive).getTime() + 24 * 60 * 60 * 1000);
    return {
      networkId: seg.networkId,
      spots: seg.spots,
      locationIds: [...new Set(seg.locationIds)],
      startDate,
      endDate,
      priceMinorTotal: toMinor(seg.priceMajor),
    };
  })
  .refine((seg) => seg.endDate > seg.startDate, {
    message: "A záródátum a kezdő dátum után kell legyen.",
  });

export const approveExtractionSchema = z
  .object({
    documentId: z.string().min(1),
    clientId: z.string().min(1, "Válasszon ügyfelet, vagy hozzon létre újat."),
    clientName: z.string().optional().default(""),
    clientTaxId: z.string().optional().default(""),
    title: z.string().min(1, "Kötelező mező."),
    status: z.enum(CAMPAIGN_STATUSES),
    segmentsJson: z.string().min(1),
  })
  .transform((data, ctx) => {
    let rawSegments: unknown;
    try {
      rawSegments = JSON.parse(data.segmentsJson);
    } catch {
      ctx.addIssue({ code: "custom", message: "Érvénytelen szegmens-adat.", path: ["segmentsJson"] });
      return z.NEVER;
    }
    const parsedSegments = z.array(campaignSegmentSchema).min(1, "Adjon meg legalább egy hálózat-szegmenst.").safeParse(rawSegments);
    if (!parsedSegments.success) {
      ctx.addIssue({ code: "custom", message: parsedSegments.error.issues[0]?.message ?? "Érvénytelen szegmens-adat.", path: ["segmentsJson"] });
      return z.NEVER;
    }
    const segments = parsedSegments.data;
    const startDate = segments.reduce((min, s) => (s.startDate < min ? s.startDate : min), segments[0].startDate);
    const endDate = segments.reduce((max, s) => (s.endDate > max ? s.endDate : max), segments[0].endDate);
    return {
      documentId: data.documentId,
      clientId: data.clientId === "__new__" ? null : data.clientId,
      clientName: data.clientName,
      clientTaxId: data.clientTaxId || null,
      title: data.title,
      status: data.status,
      startDate,
      endDate,
      segments,
    };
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
