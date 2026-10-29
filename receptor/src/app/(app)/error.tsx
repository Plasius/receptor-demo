"use client";

import { Button } from "@/components/ui/button";

/**
 * Safety net for an action that throws (e.g. a permission refusal for a
 * read-only login reaching a control that was not greyed out): a plain
 * Hungarian message instead of the framework's error screen.
 */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md space-y-3 py-16 text-center">
      <h2 className="text-lg font-semibold">Ez a művelet nem sikerült</h2>
      <p className="text-sm text-muted-foreground">
        Lehet, hogy ehhez nincs jogosultságod (csak megtekintés), vagy átmeneti hiba történt. Semmi nem változott.
      </p>
      <Button readOnlySafe variant="outline" onClick={reset}>
        Vissza
      </Button>
    </div>
  );
}
