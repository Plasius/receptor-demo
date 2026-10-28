export type PinState = "ok" | "stale" | "offline" | "unknown";

/** A map pin's colour: offline, online with a stale playlist, online and up to date, or no data. */
export function pinState(d: { status: string; playlistUpToDate: boolean | null }): PinState {
  if (d.status === "offline") return "offline";
  if (d.status !== "online") return "unknown";
  if (d.playlistUpToDate === false) return "stale";
  return d.playlistUpToDate === true ? "ok" : "unknown";
}
