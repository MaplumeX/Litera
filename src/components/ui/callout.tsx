import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

// Full-perimeter subtle fill + 1px semantic border (never a thick left-edge accent stripe),
// with WCAG AA contrast verified across light and dark tokens.
// See ADR 2026-12-25-soft-native-craft-system.
const calloutVariants = cva(
  "flex items-center gap-2.5 rounded-lg border text-xs [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        info: "border-primary-border bg-primary-subtle text-foreground [&>[data-slot=callout-icon]]:text-primary",
        success: "border-success-border bg-success-subtle text-success",
        warning: "border-warning-border bg-warning-subtle text-warning",
        destructive: "border-destructive-border bg-destructive-subtle text-destructive",
      },
      density: {
        compact: "px-3 py-2",
        default: "px-3.5 py-2.5",
      },
    },
    defaultVariants: {
      tone: "info",
      density: "compact",
    },
  },
);

const DEFAULT_ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  destructive: AlertCircle,
} as const;

export interface CalloutProps
  extends React.ComponentProps<"div">,
    VariantProps<typeof calloutVariants> {
  /** Custom leading icon; pass `null` to omit the icon. */
  icon?: React.ReactNode;
  /** Optional trailing action button or controls. */
  action?: React.ReactNode;
  /** Optional dismiss handler rendered as a quiet icon button. */
  onDismiss?: () => void;
  dismissLabel?: string;
}

function Callout({
  className,
  tone = "info",
  density = "compact",
  icon,
  action,
  onDismiss,
  dismissLabel = "Dismiss",
  role,
  children,
  ...props
}: CalloutProps) {
  const resolvedTone = tone ?? "info";
  const DefaultIcon = DEFAULT_ICONS[resolvedTone];
  const resolvedRole = role ?? (resolvedTone === "destructive" ? "alert" : "status");

  return (
    <div
      data-slot="callout"
      data-tone={resolvedTone}
      role={resolvedRole}
      className={cn(calloutVariants({ tone: resolvedTone, density }), className)}
      {...props}
    >
      {icon === null ? null : (
        <span data-slot="callout-icon" className="inline-flex shrink-0 items-center" aria-hidden="true">
          {icon ?? <DefaultIcon className="size-3.5" />}
        </span>
      )}
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm opacity-75 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export { Callout, calloutVariants };
