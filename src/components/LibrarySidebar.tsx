import { useEffect, useRef, type ReactNode } from "react";
import {
  Book,
  BookCheck,
  BookOpen,
  ChartColumn,
  Library,
  Pause,
  Plus,
  Settings,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { STATUS_OPTIONS } from "@/components/LibraryShelfToolbar";
import { NavItem } from "@/components/ui/nav-item";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { LibraryStatusFilter } from "@/lib/library-shelf";

const FILTER_ICONS: Record<LibraryStatusFilter, LucideIcon> = {
  all: Library,
  unread: Book,
  reading: BookOpen,
  paused: Pause,
  finished: BookCheck,
  starred: Star,
};


interface LibrarySidebarProps {
  statusFilter: LibraryStatusFilter;
  /** Per-filter counts over the current search result. */
  counts: Record<LibraryStatusFilter, number>;
  onStatusFilterChange: (value: LibraryStatusFilter) => void;
  onImport: () => void;
  importing: boolean;
  trashCount: number;
  onOpenTrash: () => void;
  /** The Reading stats page is showing, in place of the shelf. */
  statsActive?: boolean;
  onOpenStats?: () => void;
  busy: boolean;
  /** Move focus to the active filter on mount, for the narrow-window drawer. */
  autoFocus?: boolean;
  /** Titlebar row on top, when the sidebar runs the window's full height. */
  header?: ReactNode;
  /** The mobile drawer also leads to Settings; desktop has it in the titlebar. */
  onOpenSettings?: () => void;
  /** Width in px when docked; the drawer keeps the default. */
  width?: number;
  className?: string;
}

/**
 * The shelf's navigation: status filters on top, the rare global actions
 * (Import, Trash) pinned to the bottom. Every item is always present, so
 * nothing shifts as counts change; a zero count shows nothing. Groups are
 * set apart by space and the sidebar by its tone, not by rules.
 */
export function LibrarySidebar({
  statusFilter,
  counts,
  onStatusFilterChange,
  onImport,
  importing,
  trashCount,
  onOpenTrash,
  statsActive = false,
  onOpenStats,
  busy,
  autoFocus = false,
  header,
  onOpenSettings,
  width,
  className,
}: LibrarySidebarProps) {
  const { t } = useT();
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (autoFocus) activeRef.current?.focus();
  }, [autoFocus]);

  return (
    <aside
      className={cn(
        "flex w-52 shrink-0 flex-col bg-sidebar text-sidebar-foreground",
        className,
      )}
      style={width === undefined ? undefined : { width }}
    >
      {header}
      <nav
        aria-label={t("library.statusFilter")}
        className={cn("flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2.5", header && "pt-1.5")}
      >
        {STATUS_OPTIONS.map((option) => {
          const active = !statsActive && option.value === statusFilter;
          const Icon = FILTER_ICONS[option.value];
          return (
            <NavItem
              key={option.value}
              ref={active ? activeRef : undefined}
              active={active}
              icon={<Icon className="size-4 shrink-0" aria-hidden />}
              count={counts[option.value]}
              announceZeroCount
              onClick={() => onStatusFilterChange(option.value)}
              // Starred is orthogonal to Reading status, not a fifth status.
              className={cn(option.value === "starred" && "mt-3")}
            >
              {t(option.labelKey)}
            </NavItem>
          );
        })}
      </nav>
      <div className="flex flex-col gap-0.5 border-t border-sidebar-border/70 p-2.5">
        {onOpenStats && (
          <NavItem
            active={statsActive}
            icon={<ChartColumn className="size-4 shrink-0" aria-hidden />}
            onClick={onOpenStats}
          >
            {t("stats.title")}
          </NavItem>
        )}
        <NavItem
          icon={<Plus className="size-4 shrink-0" aria-hidden />}
          onClick={onImport}
          disabled={busy}
        >
          {importing ? t("library.importing") : t("library.importBooks")}
        </NavItem>
        {/* Always present so its position is stable; an empty Trash opens
            the dialog's empty state. */}
        <NavItem
          aria-label={t("library.trash")}
          data-trash-count={trashCount}
          icon={<Trash2 className="size-4 shrink-0" aria-hidden />}
          count={trashCount > 0 ? trashCount : undefined}
          onClick={onOpenTrash}
          disabled={busy}
        >
          {t("library.trash")}
        </NavItem>
        {onOpenSettings && (
          <NavItem
            icon={<Settings className="size-4 shrink-0" aria-hidden />}
            onClick={onOpenSettings}
          >
            {t("library.settings")}
          </NavItem>
        )}
      </div>
    </aside>
  );
}
