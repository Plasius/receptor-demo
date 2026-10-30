import { z } from "zod";

/**
 * Request schemas for the player API. These describe what an Android device
 * sends, so they are intentionally strict: a malformed play-log batch must be
 * rejected loudly rather than silently distorting proof-of-play evidence.
 *
 * Contract reference: docs/player-api.md
 */

export const registerRequestSchema = z.object({
  registrationToken: z.string().min(1),
  hardware: z
    .object({
      androidVersion: z.string().optional(),
      manufacturer: z.string().optional(),
      model: z.string().optional(),
      appVersion: z.string().optional(),
      screenWidthPx: z.coerce.number().int().positive().optional(),
      screenHeightPx: z.coerce.number().int().positive().optional(),
    })
    .optional()
    .default({}),
});

export const heartbeatRequestSchema = z.object({
  /** Device-clock timestamp. Compared against server time to measure drift (FM-30). */
  sentAt: z.string().datetime().optional(),
  appVersion: z.string().optional(),
  playlistVersion: z.string().optional(),
  uptimeSec: z.coerce.number().int().nonnegative().optional(),
  freeStorageBytes: z.coerce.number().nonnegative().optional(),
  totalStorageBytes: z.coerce.number().nonnegative().optional(),
  freeMemoryBytes: z.coerce.number().nonnegative().optional(),
  screenOn: z.boolean().optional(),
  networkType: z.enum(["wifi", "ethernet", "cellular"]).optional(),
  lastPlaybackError: z.string().max(500).nullish(),
  pendingPlayLogHours: z.coerce.number().int().nonnegative().optional(),
  /** Screen volume right now (0–100), incl. a technician's change with the remote. Player v67+. */
  audioPercent: z.coerce.number().int().min(0).max(100).optional(),
  /** The last setVolume command the player applied; clears the pending command when it matches. */
  appliedVolumeRequestId: z.string().max(100).optional(),
  /** Panel brightness right now (0–100), incl. a change made on site. */
  brightnessPercent: z.coerce.number().int().min(0).max(100).optional(),
  /** The last setBrightness command the player applied; clears the pending command when it matches. */
  appliedBrightnessRequestId: z.string().max(100).optional(),
  /**
   * The last reboot command the player carried out. Persisted across the reboot
   * and sent on every heartbeat from then on; only a match with the pending
   * request counts.
   */
  appliedRebootRequestId: z.string().max(100).optional(),
  /** Player v94+: when the connection watchdog last rebooted the unit (sent on every heartbeat). */
  connectivityRebootAt: z.string().datetime().optional(),
  /** Asset register (anti-theft): hardware identity, sent at boot and once a day. */
  hardware: z
    .object({
      serial: z.string().max(64).optional(),
      wifiMac: z.string().max(64).optional(),
      ethMac: z.string().max(64).optional(),
      model: z.string().max(64).optional(),
    })
    .optional(),
  /** Tamper log (anti-theft): resent until the response lists the id in acceptedEventIds. */
  events: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        type: z.string().min(1).max(40),
        at: z.string().datetime(),
        detail: z.string().max(200).optional(),
      }),
    )
    .max(200)
    .optional(),
});

export const playLogEntrySchema = z.object({
  /** Must be an exact UTC hour — enforced further by checkHourStart. */
  hourStart: z.string().datetime(),
  slotIndex: z.coerce.number().int().nonnegative(),
  /** Legacy name: since campaign = booking, both carry the campaign id. Either is accepted. */
  bookingId: z.string().nullish(),
  campaignId: z.string().nullish(),
  mediaAssetId: z.string().nullish(),
  kind: z.enum(["direct", "programmatic", "fallback"]).optional().default("direct"),
  /** Broadsign Air play id; reconciliation only, the authoritative proof is their confirm_playback. */
  externalRef: z.string().nullish(),
  playCount: z.coerce.number().int().nonnegative(),
  playedMs: z.coerce.number().int().nonnegative(),
  errorCount: z.coerce.number().int().nonnegative().optional().default(0),
});

export const playLogRequestSchema = z.object({
  /** Batched hours. Capped so one device cannot submit an unbounded payload. */
  entries: z.array(playLogEntrySchema).min(1).max(2000),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;
export type PlayLogEntry = z.infer<typeof playLogEntrySchema>;
