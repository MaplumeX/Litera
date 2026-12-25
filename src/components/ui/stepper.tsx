import { useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

// Unified concentric numeric stepper: outer rounded-md (10px) recessed track with p-0.5 (2px)
// and inner rounded-sm (8px) step buttons, replacing scattered 3-box numeric inputs.
// See ADR 2026-12-25-soft-native-craft-system.
export interface StepperProps {
  /** Accessible label for the numeric input. */
  ariaLabel: string;
  /** Current numeric value. */
  value: number;
  /** Formatted string shown when not actively editing. */
  displayValue: string;
  min: number;
  max: number;
  step: number;
  /** Optional unit shown inline inside the track (e.g. "px", "em"). */
  unit?: string;
  decreaseLabel: string;
  increaseLabel: string;
  onChange: (value: number) => void;
  /** Custom parser for typed input; defaults to parsing finite floats with optional unit suffix. */
  parseInput?: (raw: string) => number | null;
  /** Custom clamp/snap helper; defaults to clamping to [min, max]. */
  normalize?: (value: number) => number;
  disabled?: boolean;
  /** Extra attributes forwarded onto the inner <input> (e.g. data-typography-stepper). */
  inputDataAttr?: string;
  className?: string;
}

const TRAILING_UNIT = /(?:px|em|rem|%)$/i;

function defaultParseInput(raw: string): number | null {
  const cleaned = raw.trim().replace(TRAILING_UNIT, "").trim();
  if (!cleaned) return null;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function defaultNormalize(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function Stepper({
  ariaLabel,
  value,
  displayValue,
  min,
  max,
  step,
  unit,
  decreaseLabel,
  increaseLabel,
  onChange,
  parseInput = defaultParseInput,
  normalize,
  disabled = false,
  inputDataAttr,
  className,
}: StepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const ignoreBlurRef = useRef(false);

  const clampValue = (next: number) =>
    normalize ? normalize(next) : defaultNormalize(next, min, max);

  function commit(raw: string) {
    const parsed = parseInput(raw);
    if (parsed == null) return;
    const next = clampValue(parsed);
    if (next !== value) onChange(next);
  }

  function stepBy(delta: number) {
    const next = clampValue(value + delta);
    if (next !== value) onChange(next);
  }

  const inputExtra = inputDataAttr ? { [inputDataAttr]: "" } : undefined;

  return (
    <div
      data-slot="stepper"
      className={cn(
        "inline-flex h-8 items-center gap-0.5 rounded-md bg-muted p-0.5 ring-1 ring-border/70 transition-shadow focus-within:ring-2 focus-within:ring-ring/40",
        disabled && "opacity-50",
        className,
      )}
    >
      <button
        type="button"
        aria-label={decreaseLabel}
        disabled={disabled || value <= min}
        onClick={() => stepBy(-step)}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm bg-control text-foreground shadow-control transition-[background-color,transform,opacity] duration-150 hover:bg-control-hover active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 disabled:shadow-none motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        <Minus className="size-3" aria-hidden="true" />
      </button>

      <div className="flex items-center justify-center px-0.5">
        <input
          type="text"
          aria-label={ariaLabel}
          inputMode="decimal"
          disabled={disabled}
          value={draft ?? displayValue}
          onFocus={() => setDraft(displayValue)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            if (ignoreBlurRef.current) {
              ignoreBlurRef.current = false;
              setDraft(null);
              return;
            }
            const raw = event.currentTarget.value;
            setDraft(null);
            commit(raw);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              ignoreBlurRef.current = true;
              const raw = event.currentTarget.value;
              setDraft(null);
              commit(raw);
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              ignoreBlurRef.current = true;
              setDraft(null);
              event.currentTarget.blur();
            }
          }}
          className="h-7 w-10 rounded-xs bg-transparent px-0.5 text-center text-xs font-medium tabular-nums text-foreground outline-none selection:bg-primary selection:text-primary-foreground focus-visible:bg-background"
          {...inputExtra}
        />
        {unit ? (
          <span className="pr-1 text-2xs tabular-nums text-muted-foreground select-none">
            {unit}
          </span>
        ) : null}
      </div>

      <button
        type="button"
        aria-label={increaseLabel}
        disabled={disabled || value >= max}
        onClick={() => stepBy(step)}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm bg-control text-foreground shadow-control transition-[background-color,transform,opacity] duration-150 hover:bg-control-hover active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 disabled:shadow-none motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        <Plus className="size-3" aria-hidden="true" />
      </button>
    </div>
  );
}
