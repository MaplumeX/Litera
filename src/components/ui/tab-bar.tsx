import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// Distinct from SegmentedControl (role="radiogroup" for settings): TabBar owns
// role="tablist" / role="tab" view switching across desktop and touch shells.
// See ADR 2026-12-25-soft-native-craft-system.

export interface TabBarOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  count?: number;
  disabled?: boolean;
  id?: string;
  controls?: string;
  testId?: string;
}

export type TabBarSize = "sm" | "touch";
export type TabBarVariant = "pill" | "underline";

export interface TabBarProps<T extends string> {
  value: T;
  options: readonly TabBarOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  size?: TabBarSize;
  variant?: TabBarVariant;
  fullWidth?: boolean;
  className?: string;
  tabClassName?: string;
}

export function TabBar<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  size = "sm",
  variant = "pill",
  fullWidth = false,
  className,
  tabClassName,
}: TabBarProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const touch = size === "touch";

  function moveFocus(from: number, delta: number) {
    const count = options.length;
    if (count === 0) return;
    for (let step = 1; step <= count; step++) {
      const next = (from + delta * step + count * step) % count;
      if (!options[next]?.disabled) {
        buttonRefs.current[next]?.focus();
        onChange(options[next].value);
        return;
      }
    }
  }

  function focusEdge(edge: "start" | "end") {
    const indices =
      edge === "start"
        ? options.map((_, i) => i)
        : options.map((_, i) => options.length - 1 - i);
    for (const idx of indices) {
      if (!options[idx]?.disabled) {
        buttonRefs.current[idx]?.focus();
        onChange(options[idx].value);
        return;
      }
    }
  }

  return (
    <div
      data-slot="tab-bar"
      data-size={size}
      data-variant={variant}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center",
        variant === "pill" &&
          (touch ? "gap-1 rounded-full bg-muted p-1" : "gap-0.5 rounded-lg bg-muted p-[3px]"),
        variant === "underline" && "gap-1 border-b border-border",
        fullWidth && "w-full",
        className,
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              buttonRefs.current[index] = node;
            }}
            id={option.id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={option.controls}
            data-testid={option.testId}
            disabled={option.disabled}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                moveFocus(index, 1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                moveFocus(index, -1);
              } else if (event.key === "Home") {
                event.preventDefault();
                focusEdge("start");
              } else if (event.key === "End") {
                event.preventDefault();
                focusEdge("end");
              }
            }}
            className={cn(
              "inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap transition-[color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none [&_svg]:shrink-0",
              fullWidth && "flex-1",
              variant === "pill" &&
                (touch
                  ? "h-9 rounded-full px-3.5 text-sm"
                  : "h-7 rounded-sm px-2.5 text-xs"),
              variant === "pill" &&
                (selected
                  ? "bg-background font-medium text-foreground shadow-control"
                  : "text-muted-foreground hover:text-foreground"),
              variant === "underline" &&
                (touch ? "relative h-10 px-3 text-sm" : "relative h-8 px-2.5 text-xs"),
              variant === "underline" &&
                (selected
                  ? "font-medium text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary"
                  : "text-muted-foreground hover:text-foreground"),
              tabClassName,
            )}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
            {option.count !== undefined && option.count > 0 && (
              <span className="text-2xs tabular-nums opacity-75">{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
