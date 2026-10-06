import { z } from "zod";
import { toDateOnly } from "@/lib/dates";
import { toMinor } from "@/lib/money";

/**
 * A foglalási űrlapon a záródátum a felhasználó számára záró nap (inkluzív),
 * de az adatbázisban fél-nyitott [start, end) intervallumként tárolunk —
 * ezért a séma a beküldött záródátumhoz egy napot hozzáad.
 */
export const bookingSchema = z
  .object({
    networkId: z.string().min(1, "Válasszon hálózatot."),
    /// Optional: a booking may belong to a campaign; its client then comes from the campaign.
    campaignId: z.string().optional().default(""),
    startDate: z.string().min(1, "Kötelező mező."),
    endDateInclusive: z.string().min(1, "Kötelező mező."),
    clientId: z.string().optional().default(""),
    mediaName: z.string().min(1, "Kötelező mező."),
    /// The creative actually served to players. Optional: a slot can be sold
    /// before the advertiser supplies the file.
    mediaAssetId: z.string().optional().default(""),
    priceMajor: z.coerce.number().min(0).optional().default(0),
    status: z.enum(["tentative", "confirmed", "cancelled"]).default("confirmed"),
    notes: z.string().optional().default(""),
    /// Round-robin: how many full network-loop cycles each rotation item plays
    /// before switching to the next. Irrelevant while mediaSequence is empty.
    mediaRotationLoops: z.coerce.number().int().min(1).optional().default(1),
  })
  .transform((data) => {
    const startDate = toDateOnly(data.startDate);
    const endDate = new Date(toDateOnly(data.endDateInclusive).getTime() + 24 * 60 * 60 * 1000);
    return {
      networkId: data.networkId,
      campaignId: data.campaignId || null,
      startDate,
      endDate,
      clientId: data.clientId,
      mediaName: data.mediaName,
      mediaAssetId: data.mediaAssetId || null,
      priceMinor: toMinor(data.priceMajor),
      status: data.status,
      notes: data.notes,
      mediaRotationLoops: data.mediaRotationLoops,
    };
  })
  .refine((data) => data.endDate > data.startDate, {
    message: "A záródátum a kezdő dátum után kell legyen.",
    path: ["endDateInclusive"],
  })
  .refine((data) => data.clientId || data.campaignId, {
    message: "Válasszon ügyfelet vagy kampányt.",
    path: ["clientId"],
  });
