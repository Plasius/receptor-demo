"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const grouping = new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 0 });

/** "1340000" → "1 340 000" (whole forints, Hungarian grouping); keeps a lone "-" while typing. */
function format(raw: string): string {
  if (raw === "" || raw === "-") return raw;
  return grouping.format(Number(raw));
}

/** Whatever was typed or pasted → plain digits, with an optional leading minus. */
function parse(text: string, allowNegative: boolean): string {
  const negative = allowNegative && text.trim().startsWith("-");
  const digits = text.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return negative ? `-${digits}` : digits;
}

type MoneyInputProps = Omit<React.ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange"> & {
  /** Uncontrolled: the starting amount in forints. */
  defaultValue?: number | null;
  /** Controlled: the amount in forints (null = empty). */
  value?: number | null;
  onValueChange?: (value: number | null) => void;
  /** E.g. a deduction entered as a negative number. */
  allowNegative?: boolean;
};

/**
 * Forint amount field that shows thousands grouping as you type
 * ("1 340 000 Ft") while the form still submits the plain number under
 * `name` (a hidden input), so server-side parsing is unchanged.
 */
export function MoneyInput({
  name,
  defaultValue,
  value,
  onValueChange,
  allowNegative = false,
  className,
  ...props
}: MoneyInputProps) {
  const controlled = value !== undefined;
  const initial = (controlled ? value : defaultValue) ?? null;
  const [raw, setRaw] = React.useState(initial === null ? "" : String(Math.round(initial)));
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Follow a controlled value set from outside (e.g. a form reset by the parent),
  // adjusting state during render rather than in an effect.
  const [seenValue, setSeenValue] = React.useState(value);
  if (controlled && value !== seenValue) {
    setSeenValue(value);
    const next = value === null ? "" : String(Math.round(value));
    if (raw !== next && !(raw === "-" && next === "")) setRaw(next);
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const el = e.target;
    // Keep the caret after the same number of digits once the grouping changes.
    const digitsBeforeCaret = el.value.slice(0, el.selectionStart ?? el.value.length).replace(/\D/g, "").length;
    const next = parse(el.value, allowNegative);
    setRaw(next);
    onValueChange?.(next === "" || next === "-" ? null : Number(next));
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      let pos = 0;
      let seen = 0;
      while (pos < input.value.length && seen < digitsBeforeCaret) {
        if (/\d/.test(input.value[pos])) seen += 1;
        pos += 1;
      }
      input.setSelectionRange(pos, pos);
    });
  }

  return (
    <div className="relative">
      <Input
        {...props}
        ref={inputRef}
        type="text"
        inputMode={allowNegative ? "text" : "numeric"}
        autoComplete="off"
        value={format(raw)}
        onChange={handleChange}
        className={cn("pr-9 tabular-nums", className)}
      />
      <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-muted-foreground">
        Ft
      </span>
      {name && <input type="hidden" name={name} value={raw === "-" ? "" : raw} />}
    </div>
  );
}
