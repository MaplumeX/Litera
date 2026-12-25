import * as React from "react";
import { cn } from "@/lib/utils";

/** A row of side navigation on the window's base tone: the shelf's filters, Settings' sections. */
export const NAV_ITEM_CLASS =
  "flex h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm transition-[color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none";

export const NAV_ITEM_IDLE_CLASS = "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground";

export const NAV_ITEM_ACTIVE_CLASS =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-control [&>svg]:text-primary";

export interface NavItemProps extends React.ComponentProps<"button"> {
  active?: boolean;
  icon?: React.ReactNode;
  count?: number;
  /** Keep screen-reader zero announcements when count is 0 (e.g. Library filters). */
  announceZeroCount?: boolean;
  trailing?: React.ReactNode;
}

const NavItem = React.forwardRef<HTMLButtonElement, NavItemProps>(function NavItem(
  {
    active = false,
    icon,
    count,
    announceZeroCount = false,
    trailing,
    className,
    children,
    type = "button",
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="nav-item"
      data-active={active ? "true" : "false"}
      aria-current={active ? "page" : undefined}
      className={cn(
        NAV_ITEM_CLASS,
        active ? NAV_ITEM_ACTIVE_CLASS : NAV_ITEM_IDLE_CLASS,
        className,
      )}
      {...props}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{children}</span>
      {trailing}
      {count !== undefined &&
        (count > 0 ? (
          <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
        ) : announceZeroCount ? (
          <span className="sr-only">0</span>
        ) : null)}
    </button>
  );
});

export { NavItem };
