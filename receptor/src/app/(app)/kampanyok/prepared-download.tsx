"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";

type Status = { state: "ready" } | { state: "building"; done: number; total: number } | { state: "error"; error: string };

/**
 * A download that may need building first (the igazolókép ZIP and deck):
 * asks the status route, shows „Készül… N/M kép” with a bar while the server
 * reads the photos, then starts the download. Usually the file is pre-built
 * and the download starts at once.
 */
export function PreparedDownload({
  statusUrl,
  downloadUrl,
  children,
}: {
  statusUrl: string;
  downloadUrl: string;
  children: ReactNode;
}) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  async function start() {
    if (progress) return;
    setProgress({ done: 0, total: 0 });
    try {
      for (;;) {
        const res = await fetch(statusUrl, { cache: "no-store" });
        const status = (await res.json()) as Status | { error: string };
        if ("state" in status && status.state === "ready") {
          window.location.href = downloadUrl;
          break;
        }
        if (!("state" in status) || status.state === "error") {
          toast.error(status.error ?? "A fájl nem készült el.");
          break;
        }
        setProgress({ done: status.done, total: status.total });
        await new Promise((r) => setTimeout(r, 700));
      }
    } catch {
      toast.error("A fájl nem készült el — próbáld újra.");
    }
    setProgress(null);
  }

  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        onClick={start}
        disabled={progress !== null}
        className="inline-flex items-center gap-1 font-medium underline disabled:no-underline disabled:opacity-70"
      >
        {children}
      </button>
      {progress && (
        <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <span className="h-1.5 w-28 overflow-hidden rounded bg-muted">
            <span className="block h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
          </span>
          {progress.total > 0 ? `Készül… ${progress.done}/${progress.total} kép` : "Készül…"}
        </span>
      )}
    </span>
  );
}
