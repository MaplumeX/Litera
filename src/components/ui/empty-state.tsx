import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  /** Compact padding for sidebars and dialogs; default centers inside a main stage. */
  density?: "compact" | "default";
  /** Quiet neutral badge for secondary panels, primary-subtle for main entry surfaces. */
  iconTone?: "primary" | "neutral";
  className?: string;
}

function EmptyState({
  icon,
  title,
  description,
  action,
  children,
  density = "default",
  iconTone = "primary",
  className,
}: EmptyStateProps) {
  const compact = density === "compact";
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-3 px-4 py-8" : "gap-4 px-6 py-10",
        className,
      )}
    >
      {icon && (
        <span
          aria-hidden="true"
          className={cn(
            "flex items-center justify-center rounded-2xl shadow-card [&_svg]:size-5",
            compact ? "size-10" : "size-11",
            iconTone === "primary"
              ? "bg-primary-subtle text-primary"
              : "bg-surface-subtle text-muted-foreground",
          )}
        >
          {icon}
        </span>
      )}
      <div className="space-y-1">
        <h3 className={cn("font-semibold text-foreground", compact ? "text-sm" : "text-base")}>
          {title}
        </h3>
        {description && (
          <p className="mx-auto max-w-[42ch] text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex flex-wrap items-center justify-center gap-2">{action}</div>}
      {children}
    </div>
  );
}

export { EmptyState };
