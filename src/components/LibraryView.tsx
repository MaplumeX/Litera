import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { BookRecord, ReadingStatus } from "@/types/library";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import {
  WindowControls,
  titlebarClassName,
  useMacFullscreen,
  useTitlebarWindowDrag,
} from "@/components/WindowControls";
import { BookOpen, PanelLeft, Plus, Settings, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BookCard,
  BookListHeader,
  BookListRow,
  handleBookListKeyDown,
} from "@/components/BookCard";
import { BookDetailsDialog } from "@/components/BookDetailsDialog";
import { ContinueReadingHero } from "@/components/ContinueReadingHero";
import { TrashDialog } from "@/components/TrashDialog";
import {
  LibrarySelectionBar,
  LibraryShelfToolbar,
} from "@/components/LibraryShelfToolbar";
import { LibrarySidebar } from "@/components/LibrarySidebar";
import { ReadingStatsPage } from "@/components/stats/ReadingStatsPage";
import {
  BookImportConfirmDialog,
  BookImportNotices,
} from "@/components/BookImportFeedback";
import { useT } from "@/lib/i18n";
import { detectDesktopOs } from "@/lib/platform";
import { lockColResizeCursor } from "@/lib/resize-cursor";
import type { LibraryStatusFilter } from "@/lib/library-shelf";
import {
  clampLibrarySidebarWidth,
  LIBRARY_SIDEBAR_WIDTH_DEFAULT_MACOS,
  LIBRARY_SIDEBAR_WIDTH_MIN,
  LIBRARY_SIDEBAR_WIDTH_MIN_MACOS,
  loadLibrarySidebarCollapsed,
  loadLibrarySidebarWidth,
  saveLibrarySidebarCollapsed,
  saveLibrarySidebarWidth,
} from "@/lib/library-shelf-prefs";
import { useLibraryShelf } from "@/lib/use-library-shelf";
import { Notice, NoticeStack } from "@/components/Notice";

interface LibraryViewProps {
  onOpenBook: (bookId: string) => void | Promise<void>;
  openingBookId?: string | null;
  onOpenSettings: () => void;
  /** Override macOS native fullscreen detection (used by App and tests). */
  macFullscreen?: boolean;
  /** Notices from outside the shelf, floated in the same stack as its own. */
  appNotices?: ReactNode;
}

function isEpubPath(path: string): boolean {
  return path.toLowerCase().endsWith(".epub");
}

/** Escape and select-all belong to an open dialog or menu, not the shelf. */
function overlayOpen(): boolean {
  return (
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
    ) !== null
  );
}

function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable)
  );
}

/** Below Tailwind's `md` the sidebar becomes a drawer. */
const WIDE_QUERY = "(min-width: 48rem)";

function matchesWide(): boolean {
  // jsdom and very old webviews have no matchMedia: treat them as wide.
  return typeof window.matchMedia !== "function" || window.matchMedia(WIDE_QUERY).matches;
}

function useWideWindow(): boolean {
  const [wide, setWide] = useState(matchesWide);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(WIDE_QUERY);
    const onChange = () => setWide(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return wide;
}

export function LibraryView({
  onOpenBook,
  openingBookId = null,
  onOpenSettings,
  macFullscreen: macFullscreenProp,
  appNotices,
}: LibraryViewProps) {
  const { t } = useT();
  const isMac = detectDesktopOs() === "macos";
  const macFullscreen = useMacFullscreen(macFullscreenProp);
  const showTrafficLights = isMac && !macFullscreen;
  const sidebarMinWidth = showTrafficLights
    ? LIBRARY_SIDEBAR_WIDTH_MIN_MACOS
    : LIBRARY_SIDEBAR_WIDTH_MIN;
  const titlebarDrag = useTitlebarWindowDrag();
  const searchRef = useRef<HTMLInputElement>(null);
  const shelf = useLibraryShelf({ openingBookId });
  const {
    books,
    loaded,
    loadError,
    clearLoadError,
    refreshBooks,
    search,
    setSearch,
    searching,
    sort,
    order,
    view,
    statusFilter,
    statusFilterOption,
    statusCounts,
    visible,
    recents,
    cacheColumn,
    handleSortChange,
    handleOrderChange,
    handleViewChange,
    handleClearFilters,
    selectMode,
    selectedIds,
    selectedBooks,
    allVisibleSelected,
    allSelectedStarred,
    exitSelectMode,
    handleEnterSelect,
    handleSelectAll,
    handleToggleSelect,
    handleSelectRange,
    handleBatchStar,
    handleBatchStatus,
    requestDelete,
    handleDelete,
    handleToggleStar,
    handleChangeStatus,
    detailsBook,
    setDetailsBook,
    coverRev,
    handleDetailsSaved,
    trashEntries,
    handleRestoreEntry,
    handlePurgeEntry,
    handlePurgeAll,
    importing,
    importingRef,
    importFromPaths,
    handleImport,
    notices,
    dismissNotice,
    confirmOpen,
    confirmRequest,
    settleConfirm,
    busy,
  } = shelf;
  const wide = useWideWindow();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(loadLibrarySidebarCollapsed);
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    loadLibrarySidebarWidth(
      isMac ? LIBRARY_SIDEBAR_WIDTH_MIN_MACOS : LIBRARY_SIDEBAR_WIDTH_MIN,
      isMac ? LIBRARY_SIDEBAR_WIDTH_DEFAULT_MACOS : undefined,
    ),
  );
  const effectiveSidebarWidth = Math.max(sidebarWidth, sidebarMinWidth);
  const sidebarResizeRef = useRef<{
    startX: number;
    startWidth: number;
    releaseCursor: () => void;
  } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);

  const handleDroppedPaths = useCallback(async (paths: string[]) => {
    const epubs = paths.filter(isEpubPath);
    if (epubs.length === 0 || importingRef.current) return;
    await importFromPaths(epubs);
    await refreshBooks();
  }, [importFromPaths, importingRef, refreshBooks]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    try {
      void getCurrentWebviewWindow()
        .onDragDropEvent((event) => {
          if (event.payload.type === "drop") {
            void handleDroppedPaths(event.payload.paths);
          }
        })
        .then((fn) => {
          if (disposed) {
            fn();
            return;
          }
          unlisten = fn;
        })
        .catch((err) => {
          console.error("onDragDropEvent error:", err);
        });
    } catch (err) {
      console.error("onDragDropEvent error:", err);
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleDroppedPaths]);

  const handleStatusFilterChange = useCallback(
    (value: LibraryStatusFilter) => {
      shelf.handleStatusFilterChange(value);
      setStatsOpen(false);
      setDrawerOpen(false);
    },
    [shelf.handleStatusFilterChange],
  );

  // Wide windows collapse the sidebar in place (remembered); narrow ones
  // open it as a drawer over the shelf.
  const handleToggleSidebar = useCallback(() => {
    if (!wide) {
      setDrawerOpen((open) => !open);
      return;
    }
    setSidebarCollapsed((collapsed) => {
      saveLibrarySidebarCollapsed(!collapsed);
      return !collapsed;
    });
  }, [wide]);

  useEffect(() => () => {
    sidebarResizeRef.current?.releaseCursor();
  }, []);

  const startSidebarResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      sidebarResizeRef.current?.releaseCursor();
      sidebarResizeRef.current = {
        startX: e.clientX,
        startWidth: effectiveSidebarWidth,
        releaseCursor: lockColResizeCursor(),
      };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    [effectiveSidebarWidth],
  );

  const onSidebarResizeMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const state = sidebarResizeRef.current;
      if (!state) return;
      setSidebarWidth(
        clampLibrarySidebarWidth(state.startWidth + e.clientX - state.startX, sidebarMinWidth),
      );
    },
    [sidebarMinWidth],
  );

  const endSidebarResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const state = sidebarResizeRef.current;
      if (!state) return;
      sidebarResizeRef.current = null;
      state.releaseCursor();
      const next = clampLibrarySidebarWidth(
        state.startWidth + e.clientX - state.startX,
        sidebarMinWidth,
      );
      setSidebarWidth(next);
      saveLibrarySidebarWidth(next, sidebarMinWidth);
    },
    [sidebarMinWidth],
  );

  const cancelSidebarResize = useCallback(() => {
    const state = sidebarResizeRef.current;
    if (!state) return;
    sidebarResizeRef.current = null;
    state.releaseCursor();
    setSidebarWidth(state.startWidth);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (!selectMode || overlayOpen() || isTextEntry(event.target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        exitSelectMode();
      } else if (mod && event.key.toLowerCase() === "a") {
        event.preventDefault();
        handleSelectAll();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exitSelectMode, handleSelectAll, selectMode]);

  const bookProps = {
    onOpen: onOpenBook,
    onDelete: handleDelete,
    onDetails: setDetailsBook,
    onToggleStar: (target: BookRecord) => void handleToggleStar(target),
    onChangeStatus: (target: BookRecord, status: ReadingStatus) =>
      void handleChangeStatus(target, status),
    deleteDisabled: busy,
    selectMode,
    onToggleSelect: handleToggleSelect,
    onSelectRange: handleSelectRange,
    onEnterSelect: handleEnterSelect,
    openDisabled: importing,
    statusFilter,
  };

  const sidebarProps = {
    statusFilter,
    counts: statusCounts,
    onStatusFilterChange: handleStatusFilterChange,
    onImport: () => {
      setDrawerOpen(false);
      void handleImport();
    },
    importing,
    trashCount: trashEntries.length,
    onOpenTrash: () => {
      setDrawerOpen(false);
      setTrashOpen(true);
    },
    statsActive: statsOpen,
    onOpenStats: () => {
      setDrawerOpen(false);
      if (selectMode) exitSelectMode();
      setStatsOpen(true);
    },
    busy,
  };

  // The sidebar runs the window's full height when docked, so the window's
  // brand row moves into it; otherwise the titlebar carries it.
  const sidebarDocked = loaded && wide && !sidebarCollapsed;
  const headerAboveCard = isMac && !sidebarDocked;
  const brand = (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        className="text-muted-foreground"
        onClick={handleToggleSidebar}
        aria-label={t("library.toggleSidebar")}
        aria-expanded={wide ? !sidebarCollapsed : drawerOpen}
        disabled={!loaded}
      >
        <PanelLeft />
      </Button>
      <span
        aria-hidden
        className="flex size-5 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
      >
        <BookOpen className="size-3" />
      </span>
      <h1
        className="min-w-0 select-none truncate text-sm font-medium"
        data-titlebar-drag
        {...titlebarDrag}
      >
        Litera
      </h1>
      <div
        className="min-h-0 min-w-0 flex-1 select-none self-stretch"
        data-titlebar-drag
        {...titlebarDrag}
      />
    </>
  );

  const titlebar = (
    <header
      className={titlebarClassName({
        bordered: false,
        trafficLightInset: !sidebarDocked && !macFullscreen,
      })}
    >
      <div className="flex min-w-0 flex-1 basis-0 items-center gap-2 self-stretch">
        {sidebarDocked ? (
          <div
            className="min-h-0 min-w-0 flex-1 select-none self-stretch"
            data-titlebar-drag
            {...titlebarDrag}
          />
        ) : (
          brand
        )}
      </div>
      <div className="relative w-full min-w-32 max-w-md">
        <Input
          ref={searchRef}
          type="text"
          placeholder={t("library.searchPlaceholder")}
          value={search}
          onChange={(e) => {
            // Searching is about the shelf: go back to where the results are.
            setStatsOpen(false);
            setSearch(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && e.currentTarget.value) {
              e.preventDefault();
              setSearch("");
            }
          }}
          className={cn(
            "peer h-8.5 w-full rounded-lg border-transparent pr-14 shadow-none focus-visible:bg-background dark:bg-muted dark:focus-visible:bg-background",
            headerAboveCard ? "bg-background/90 shadow-control" : "bg-muted",
          )}
        />
        {search ? (
          <button
            type="button"
            className="absolute right-1.5 top-1/2 flex size-5.5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("library.clearSearch")}
            onClick={() => {
              setSearch("");
              searchRef.current?.focus();
            }}
          >
            <X className="size-3.5" />
          </button>
        ) : (
          <kbd
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 rounded-xs border border-border/80 bg-background/80 px-1.5 py-0.5 font-sans text-2xs leading-none text-muted-foreground peer-focus:hidden"
            aria-hidden
          >
            {isMac ? "⌘F" : "Ctrl F"}
          </kbd>
        )}
      </div>
      <div className="flex flex-1 basis-0 items-center justify-end gap-2 self-stretch">
        <div
          className="min-h-0 min-w-0 flex-1 select-none self-stretch"
          data-titlebar-drag
          {...titlebarDrag}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={onOpenSettings}
          aria-label={t("library.settings")}
        >
          <Settings />
        </Button>
        <WindowControls />
      </div>
    </header>
  );

  const shelfBody = (
    <div className="relative flex min-h-0 flex-1">
          {loaded && !wide && drawerOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("library.statusFilter")}
              className="absolute inset-0 z-40 flex"
            >
              <LibrarySidebar {...sidebarProps} autoFocus className="shadow-float" />
              <div
                className="flex-1 bg-foreground/20"
                aria-hidden
                onClick={() => setDrawerOpen(false)}
              />
            </div>
          )}

          <div className="flex min-w-0 flex-1 flex-col">
            {/* Gutters on both edges: the shelf stays centered, and does not jump
                when a filter leaves too few books to scroll. */}
            <div className="flex-1 overflow-y-auto px-7 pb-10 [scrollbar-gutter:stable_both-edges]">
              <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col">
              {!statsOpen && recents.length > 0 && (
                <div className="pt-1">
                  <ContinueReadingHero
                    books={recents}
                    coverRev={coverRev}
                    openingBookId={openingBookId}
                    onOpen={onOpenBook}
                    onDelete={handleDelete}
                    onDetails={setDetailsBook}
                    onToggleStar={bookProps.onToggleStar}
                    onChangeStatus={bookProps.onChangeStatus}
                    onEnterSelect={handleEnterSelect}
                    deleteDisabled={busy}
                    openDisabled={importing}
                  />
                </div>
              )}
              {!statsOpen && books.length > 0 &&
                (selectMode ? (
                  <LibrarySelectionBar
                    selectedCount={selectedIds.size}
                    allSelected={allVisibleSelected}
                    onSelectAll={handleSelectAll}
                    allStarred={allSelectedStarred}
                    onToggleStar={handleBatchStar}
                    onMarkAs={handleBatchStatus}
                    onDelete={() => void requestDelete(selectedBooks)}
                    onCancel={exitSelectMode}
                    busy={busy}
                  />
                ) : (
                  <LibraryShelfToolbar
                    statusFilter={statusFilter}
                    count={visible.length}
                    searching={searching}
                    sort={sort}
                    onSortChange={handleSortChange}
                    order={order}
                    onOrderChange={handleOrderChange}
                    view={view}
                    onViewChange={handleViewChange}
                  />
                ))}
              {!loaded ? null : statsOpen ? (
                <ReadingStatsPage
                  books={books}
                  coverRev={coverRev}
                  openingBookId={openingBookId}
                  onOpenBook={onOpenBook}
                />
              ) : books.length === 0 && loadError ? (
                <div className="flex flex-1 items-center justify-center py-12">
                  <Callout tone="destructive" density="default" className="max-w-md">
                    {t("library.loadFailed", { message: loadError })}
                  </Callout>
                </div>
              ) : books.length === 0 ? (
                <div className="flex flex-1 items-center justify-center">
                  <EmptyState
                    icon={<BookOpen />}
                    title={t("library.empty")}
                    description={t("library.dropHint")}
                    action={
                      <Button shape="pill" onClick={() => void handleImport()} disabled={busy}>
                        <Plus className="size-4" />
                        <span>{importing ? t("library.importing") : t("library.importEpub")}</span>
                      </Button>
                    }
                  />
                </div>
              ) : visible.length === 0 ? (
                // The status filter is persisted, so a reopened app can land on a
                // narrowed shelf: name the filter and offer a way out.
                <div className="flex min-h-64 flex-1 items-center justify-center">
                  <EmptyState
                    density="compact"
                    title={
                      statusFilterOption && statusFilter !== "all"
                        ? t("library.noMatchesInFilter", {
                            filter: t(statusFilterOption.labelKey),
                          })
                        : t("library.noMatches")
                    }
                    action={
                      <Button size="sm" variant="outline" onClick={handleClearFilters}>
                        {t("library.clearFilters")}
                      </Button>
                    }
                  />
                </div>
              ) : (
                <div className="pt-1">
                  {view === "list" ? (
                    <div data-shelf="main">
                      <BookListHeader
                        sort={sort}
                        order={order}
                        onSortChange={handleSortChange}
                        onOrderChange={handleOrderChange}
                        selectMode={selectMode}
                        cacheColumn={cacheColumn}
                      />
                      <div
                        className="flex flex-col divide-y divide-border/50"
                        onKeyDown={handleBookListKeyDown}
                      >
                        {visible.map((book) => (
                          <BookListRow
                            key={book.id}
                            book={book}
                            opening={openingBookId === book.id}
                            selected={selectedIds.has(book.id)}
                            coverRev={coverRev[book.id]}
                            cacheColumn={cacheColumn}
                            {...bookProps}
                          />
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div data-shelf="main" className="grid grid-cols-[repeat(auto-fill,minmax(142px,1fr))] gap-x-6 gap-y-8">
                      {visible.map((book) => (
                        <BookCard
                          key={book.id}
                          book={book}
                          opening={openingBookId === book.id}
                          selected={selectedIds.has(book.id)}
                          coverRev={coverRev[book.id]}
                          {...bookProps}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
              </div>
            </div>
          </div>
        </div>
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      {sidebarDocked && (
        <>
          <LibrarySidebar
            {...sidebarProps}
            width={effectiveSidebarWidth}
            header={
              <div
                className={cn(
                  titlebarClassName({ bordered: false, trafficLightInset: !macFullscreen }),
                  "min-w-0 gap-2 overflow-hidden pr-2",
                )}
              >
                {brand}
              </div>
            }
          />
          <div
            className="absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none select-none bg-transparent hover:bg-primary/20"
            style={{ left: effectiveSidebarWidth - 3 }}
            role="separator"
            aria-orientation="vertical"
            aria-label={t("library.resizeSidebar")}
            onPointerDown={startSidebarResize}
            onPointerMove={onSidebarResizeMove}
            onPointerUp={endSidebarResize}
            onPointerCancel={cancelSidebarResize}
          />
        </>
      )}

      {/* The content floats on the window's base tone; the sidebar sits directly on it. */}
      {headerAboveCard ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {titlebar}
          <div className="mx-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-background shadow-soft">
            {shelfBody}
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "m-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-background shadow-soft",
            sidebarDocked && "ml-0",
          )}
        >
          {titlebar}
          {shelfBody}
        </div>
      )}

      <NoticeStack>
        {appNotices}
        {/* A shelf with no Books shows this in place of the shelf instead. */}
        {loadError && books.length > 0 && (
          <Notice
            tone="error"
            message={t("library.loadFailed", { message: loadError })}
            onDismiss={clearLoadError}
          />
        )}
        <BookImportNotices
          notices={notices}
          dismissNotice={dismissNotice}
          onOpenBook={onOpenBook}
          actionDisabled={importing}
        />
      </NoticeStack>

      <BookDetailsDialog
        book={detailsBook}
        coverRev={detailsBook ? coverRev[detailsBook.id] : undefined}
        open={detailsBook !== null}
        onOpenChange={(open) => {
          if (!open) setDetailsBook(null);
        }}
        onSaved={handleDetailsSaved}
      />

      <TrashDialog
        open={trashOpen}
        onOpenChange={setTrashOpen}
        entries={trashEntries}
        onRestore={(entry) => void handleRestoreEntry(entry)}
        onPurge={(entry) => void handlePurgeEntry(entry)}
        onPurgeAll={() => void handlePurgeAll()}
      />

      <BookImportConfirmDialog
        confirmOpen={confirmOpen}
        confirmRequest={confirmRequest}
        settleConfirm={settleConfirm}
      />
    </div>
  );
}
