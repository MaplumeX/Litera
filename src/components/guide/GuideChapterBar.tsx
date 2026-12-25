import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowDownToLine,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  MessageSquare,
  Search,
  X,
} from "lucide-react";
import type { BookTocEntry } from "@/agent/book/book-content";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { MobileSheet } from "@/mobile/MobileSheet";
import {
  buildGuideChapterTree,
  type GuideChapterTreeNode,
} from "@/lib/guide-chapter-tree";
import {
  searchGuideDocument,
  type GuideChapterRun,
  type GuideDocument,
  type GuideSearchHit,
} from "@/lib/guide-document";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface GuideChapterBarProps {
  document: GuideDocument;
  bookToc?: readonly BookTocEntry[];
  activeRun: GuideChapterRun;
  activeRunIndex: number;
  isViewingHistory: boolean;
  compact?: boolean;
  mobile?: boolean;
  onSelectRun: (runId: string) => void;
  onJumpLatest: () => void;
  onJumpToHit: (hit: GuideSearchHit) => void;
}

type NavItem =
  | { kind: "folder"; key: string }
  | { kind: "chapter"; key: string; runId: string; hasChildren: boolean }
  | { kind: "run"; key: string; runId: string }
  | { kind: "hit"; key: string; hit: GuideSearchHit };

function flattenVisibleNodes(
  nodes: readonly GuideChapterTreeNode[],
  expandedSet: ReadonlySet<string>,
): GuideChapterTreeNode[] {
  const out: GuideChapterTreeNode[] = [];
  const walk = (items: readonly GuideChapterTreeNode[]) => {
    for (const item of items) {
      out.push(item);
      if (item.children.length > 0 && expandedSet.has(item.key)) {
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return out;
}

/**
 * Sticky chapter-scoped navigation bar for `GuideWorkspace`: sequential
 * prev/next controls, a hierarchical guided-chapter switcher + whole-guide
 * content finder (popover on desktop, bottom sheet on mobile), and a one-click
 * return to the latest Guide cursor.
 */
export function GuideChapterBar({
  document,
  bookToc,
  activeRun,
  activeRunIndex,
  isViewingHistory,
  compact = false,
  mobile = false,
  onSelectRun,
  onJumpLatest,
  onJumpToHit,
}: GuideChapterBarProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const runs = document.runs;
  const totalRuns = runs.length;
  const prevRun = activeRunIndex > 0 ? runs[activeRunIndex - 1] : null;
  const nextRun = activeRunIndex >= 0 && activeRunIndex + 1 < totalRuns ? runs[activeRunIndex + 1] : null;
  const latestRun = totalRuns > 0 ? runs[totalRuns - 1] : null;

  const chapterTree = useMemo(
    () => buildGuideChapterTree(runs, activeRun.id, bookToc),
    [activeRun.id, bookToc, runs],
  );

  const activeChapterEntry = useMemo(
    () => chapterTree.chapters.find((entry) => entry.chapterIndex === activeRun.chapterIndex) ?? null,
    [activeRun.chapterIndex, chapterTree.chapters],
  );
  const activePassNumber =
    activeChapterEntry && activeChapterEntry.passes.length > 1
      ? (activeChapterEntry.passes.find((p) => p.run.id === activeRun.id)?.passNumber ?? 1)
      : null;

  const activeAncestors = chapterTree.ancestorsByChapter.get(activeRun.chapterIndex) ?? [];
  const activeFullPath =
    activeAncestors.length > 0
      ? [...activeAncestors, activeRun.chapterTitle].join(" › ")
      : activeRun.chapterTitle;

  const expandedSet = useMemo(() => new Set(expandedKeys), [expandedKeys]);
  const visibleTreeNodes = useMemo(
    () => flattenVisibleNodes(chapterTree.nodes, expandedSet),
    [chapterTree.nodes, expandedSet],
  );

  const trimmedQuery = query.trim();
  const lowerQuery = trimmedQuery.toLowerCase();

  const matchingRuns = useMemo(() => {
    if (!lowerQuery) return [];
    return runs.filter((run) => {
      if (run.chapterTitle.toLowerCase().includes(lowerQuery)) return true;
      const ancestors = chapterTree.ancestorsByChapter.get(run.chapterIndex);
      return Boolean(ancestors?.some((part) => part.toLowerCase().includes(lowerQuery)));
    });
  }, [chapterTree.ancestorsByChapter, lowerQuery, runs]);

  const searchHits = useMemo(
    () => (trimmedQuery ? searchGuideDocument(document, trimmedQuery, 20) : []),
    [document, trimmedQuery],
  );

  const navItems = useMemo<NavItem[]>(() => {
    if (!trimmedQuery) {
      return visibleTreeNodes.map((node) =>
        node.chapter
          ? {
              kind: "chapter",
              key: node.key,
              runId: node.chapter.latestPass.run.id,
              hasChildren: node.children.length > 0,
            }
          : { kind: "folder", key: node.key },
      );
    }
    return [
      ...matchingRuns.map((run): NavItem => ({ kind: "run", key: `run:${run.id}`, runId: run.id })),
      ...searchHits.map((hit): NavItem => ({ kind: "hit", key: `hit:${hit.id}`, hit })),
    ];
  }, [matchingRuns, searchHits, trimmedQuery, visibleTreeNodes]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (nextOpen) {
        setExpandedKeys(chapterTree.activeBranchKeys);
        setHighlightedKey(null);
      } else {
        setQuery("");
        setHighlightedKey(null);
      }
    },
    [chapterTree.activeBranchKeys],
  );

  const toggleFolder = useCallback((key: string) => {
    setExpandedKeys((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  }, []);

  const expandAll = useCallback(() => {
    setExpandedKeys(chapterTree.collapsibleKeys);
  }, [chapterTree.collapsibleKeys]);

  const collapseAll = useCallback(() => {
    setExpandedKeys((current) => {
      const sameAsActive =
        current.length === chapterTree.activeBranchKeys.length &&
        chapterTree.activeBranchKeys.every((key) => current.includes(key));
      return sameAsActive ? [] : chapterTree.activeBranchKeys;
    });
  }, [chapterTree.activeBranchKeys]);

  // Center the active chapter inside the scrollable list whenever the switcher opens.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const activeEl = list.querySelector<HTMLElement>('[data-active="true"]');
      if (!activeEl) return;
      const rowRect = activeEl.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      if (rowRect.top >= listRect.top && rowRect.bottom <= listRect.bottom) return;
      list.scrollTop += (rowRect.top + rowRect.bottom - listRect.top - listRect.bottom) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Keep the keyboard-highlighted row visible inside the scroll viewport.
  useEffect(() => {
    if (!open || !highlightedKey) return;
    const list = listRef.current;
    if (!list) return;
    const el = list.querySelector<HTMLElement>('[data-highlighted="true"]');
    el?.scrollIntoView?.({ block: "nearest" });
  }, [highlightedKey, open]);

  // Reset highlight when search text changes so Enter jumps to the top match.
  useEffect(() => {
    setHighlightedKey(null);
  }, [trimmedQuery]);

  const executeNavItem = useCallback(
    (item: NavItem) => {
      if (item.kind === "folder") {
        toggleFolder(item.key);
        return;
      }
      if (item.kind === "chapter" || item.kind === "run") {
        onSelectRun(item.runId);
        handleOpenChange(false);
        return;
      }
      onJumpToHit(item.hit);
      handleOpenChange(false);
    },
    [handleOpenChange, onJumpToHit, onSelectRun, toggleFolder],
  );

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (navItems.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const currentIdx = highlightedKey
        ? navItems.findIndex((item) => item.key === highlightedKey)
        : -1;
      const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % navItems.length;
      setHighlightedKey(navItems[nextIdx].key);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      const currentIdx = highlightedKey
        ? navItems.findIndex((item) => item.key === highlightedKey)
        : -1;
      const prevIdx = currentIdx <= 0 ? navItems.length - 1 : currentIdx - 1;
      setHighlightedKey(navItems[prevIdx].key);
      return;
    }

    if (!trimmedQuery && highlightedKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      const current = navItems.find((item) => item.key === highlightedKey);
      const isCollapsible =
        current && (current.kind === "folder" || (current.kind === "chapter" && current.hasChildren));
      if (isCollapsible) {
        const isExpanded = expandedSet.has(current.key);
        if (event.key === "ArrowRight" && !isExpanded) {
          event.preventDefault();
          toggleFolder(current.key);
        } else if (event.key === "ArrowLeft" && isExpanded) {
          event.preventDefault();
          toggleFolder(current.key);
        }
      }
      return;
    }

    if (event.key === "Enter") {
      const target =
        (highlightedKey ? navItems.find((item) => item.key === highlightedKey) : null) ??
        (trimmedQuery ? navItems[0] : null);
      if (target) {
        event.preventDefault();
        executeNavItem(target);
      }
    }
  };

  const renderChapterMeta = (
    run: GuideChapterRun,
    isActive: boolean,
    isLatest: boolean,
  ) => {
    const questionCount = run.sideThreads.length;
    const showStepCount = run.steps.length > 1;
    return (
      <>
        {isLatest && totalRuns > 1 && (
          <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-2xs font-medium text-primary">
            {t("guide.chapterLatestBadge")}
          </span>
        )}
        {showStepCount && (
          <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
            {t("guide.chapterStepsCount", { count: run.steps.length })}
          </span>
        )}
        {questionCount > 0 && (
          <span
            aria-label={t("guide.sideQuestionsCount", { count: questionCount })}
            title={t("guide.sideQuestionsCount", { count: questionCount })}
            className="inline-flex shrink-0 items-center gap-0.5 text-2xs tabular-nums text-muted-foreground"
          >
            <MessageSquare className="h-3 w-3 opacity-75" aria-hidden />
            <span>{questionCount}</span>
          </span>
        )}
        {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />}
      </>
    );
  };

  const rowIndentPx = (depth: number): number => {
    if (!chapterTree.hasHierarchy) return mobile ? 12 : 8;
    return Math.min(depth, 3) * 12 + 6;
  };

  const renderTreeNode = (node: GuideChapterTreeNode) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = hasChildren && expandedSet.has(node.key);
    const isHighlighted = highlightedKey === node.key;
    const paddingLeft = `${rowIndentPx(node.depth)}px`;

    // Pure ancestor container folder (not itself a guided chapter).
    if (!node.chapter) {
      return (
        <button
          key={node.key}
          type="button"
          data-testid="guide-chapter-folder"
          data-highlighted={isHighlighted ? "true" : undefined}
          aria-expanded={isExpanded}
          onClick={() => toggleFolder(node.key)}
          onMouseEnter={() => setHighlightedKey(node.key)}
          style={{ paddingLeft }}
          className={cn(
            "flex w-full items-center gap-1 rounded-lg pr-2 text-left transition-colors",
            mobile ? "min-h-10 rounded-xl py-2 pr-3 text-sm" : "py-1.5 text-xs",
            isHighlighted
              ? "bg-foreground/6 text-foreground"
              : "text-foreground/80 hover:bg-foreground/5 hover:text-foreground",
          )}
        >
          <span
            className={cn(
              "inline-flex shrink-0 items-center justify-center text-muted-foreground",
              mobile ? "h-6 w-6" : "h-5 w-5",
            )}
            aria-hidden
          >
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </span>
          <Tip label={node.label} side="right" overflowOnly>
            <span className="min-w-0 flex-1 truncate font-medium">{node.label}</span>
          </Tip>
          {node.hasActive && !isExpanded && (
            <span
              aria-hidden
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
            />
          )}
          <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
            {t("guide.chapterGroupCount", { count: node.chapterCount })}
          </span>
        </button>
      );
    }

    const entry = node.chapter;
    const isFoldedMultiPass = entry.passes.length > 1;

    // Single-pass guided chapter.
    if (!isFoldedMultiPass) {
      const { run, runIndex } = entry.passes[0];
      const isActive = run.id === activeRun.id;
      const isLatest = runIndex === totalRuns - 1;

      if (!hasChildren) {
        return (
          <button
            key={node.key}
            type="button"
            data-testid="guide-chapter-option"
            data-active={isActive ? "true" : undefined}
            data-highlighted={isHighlighted ? "true" : undefined}
            onClick={() => {
              onSelectRun(run.id);
              handleOpenChange(false);
            }}
            onMouseEnter={() => setHighlightedKey(node.key)}
            style={{ paddingLeft }}
            className={cn(
              "flex w-full items-center gap-1.5 rounded-lg pr-2 text-left transition-colors",
              mobile ? "min-h-11 rounded-xl py-2 pr-3 text-sm" : "py-1.5 text-xs",
              isActive
                ? "bg-primary/10 font-medium text-primary"
                : isHighlighted
                  ? "bg-foreground/6 text-foreground"
                  : "text-foreground/90 hover:bg-foreground/5",
            )}
          >
            {chapterTree.hasHierarchy && (
              <span
                className={cn(
                  "shrink-0",
                  node.depth === 0 ? (mobile ? "w-6" : "w-5") : mobile ? "w-5" : "w-4",
                )}
                aria-hidden
              />
            )}
            <Tip label={run.chapterTitle} side="right" overflowOnly>
              <span className="min-w-0 flex-1 truncate">{run.chapterTitle}</span>
            </Tip>
            {renderChapterMeta(run, isActive, isLatest)}
          </button>
        );
      }

      // Guided chapter that ALSO has guided child sub-sections.
      return (
        <div
          key={node.key}
          data-active={isActive ? "true" : undefined}
          data-highlighted={isHighlighted ? "true" : undefined}
          onMouseEnter={() => setHighlightedKey(node.key)}
          style={{ paddingLeft }}
          className={cn(
            "flex w-full items-center gap-1 rounded-lg pr-2 transition-colors",
            mobile ? "min-h-11 rounded-xl py-1.5 pr-3 text-sm" : "py-1 text-xs",
            isActive
              ? "bg-primary/10 font-medium text-primary"
              : isHighlighted
                ? "bg-foreground/6 text-foreground"
                : "text-foreground/90 hover:bg-foreground/5",
          )}
        >
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-label={isExpanded ? t("toc.collapse") : t("toc.expand")}
            onClick={() => toggleFolder(node.key)}
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground",
              mobile ? "h-7 w-7" : "h-5 w-5",
            )}
          >
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            data-testid="guide-chapter-option"
            onClick={() => {
              onSelectRun(run.id);
              handleOpenChange(false);
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
          >
            <Tip label={run.chapterTitle} side="right" overflowOnly>
              <span className="min-w-0 flex-1 truncate">{run.chapterTitle}</span>
            </Tip>
            {renderChapterMeta(run, isActive, isLatest)}
          </button>
        </div>
      );
    }

    // Multi-pass (re-read) folded chapter group.
    const groupHasActive = entry.passes.some((p) => p.run.id === activeRun.id);
    const groupHasLatest = entry.hasLatest;
    return (
      <div
        key={node.key}
        data-testid="guide-chapter-folded-group"
        data-active={groupHasActive ? "true" : undefined}
        data-highlighted={isHighlighted ? "true" : undefined}
        onMouseEnter={() => setHighlightedKey(node.key)}
        style={{ paddingLeft }}
        className={cn(
          "rounded-lg py-1.5 pr-2 transition-colors",
          mobile && "rounded-xl py-2 pr-3",
          groupHasActive
            ? "bg-primary/5"
            : isHighlighted
              ? "bg-foreground/6"
              : "hover:bg-foreground/5",
        )}
      >
        <div className={cn("flex items-center gap-1.5", mobile ? "text-sm" : "text-xs")}>
          {hasChildren ? (
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={isExpanded ? t("toc.collapse") : t("toc.expand")}
              onClick={() => toggleFolder(node.key)}
              className={cn(
                "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground",
                mobile ? "h-7 w-7" : "h-5 w-5",
              )}
            >
              {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          ) : chapterTree.hasHierarchy ? (
            <span
              className={cn(
                "shrink-0",
                node.depth === 0 ? (mobile ? "w-6" : "w-5") : mobile ? "w-5" : "w-4",
              )}
              aria-hidden
            />
          ) : null}
          <Tip label={entry.chapterTitle} side="right" overflowOnly>
            <button
              type="button"
              onClick={() => {
                onSelectRun(entry.latestPass.run.id);
                handleOpenChange(false);
              }}
              className={cn(
                "min-w-0 flex-1 truncate text-left",
                groupHasActive ? "font-medium text-primary" : "text-foreground/90",
              )}
            >
              {entry.chapterTitle}
            </button>
          </Tip>
          {groupHasLatest && totalRuns > 1 && (
            <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-2xs font-medium text-primary">
              {t("guide.chapterLatestBadge")}
            </span>
          )}
        </div>
        <div
          className={cn(
            "mt-1.5 flex flex-wrap items-center gap-1.5",
            chapterTree.hasHierarchy && (node.depth === 0 ? (mobile ? "pl-7" : "pl-6") : mobile ? "pl-6" : "pl-5"),
          )}
        >
          {entry.passes.map(({ run, passNumber }) => {
            const isActive = run.id === activeRun.id;
            return (
              <button
                key={run.id}
                type="button"
                data-testid="guide-chapter-option"
                onClick={() => {
                  onSelectRun(run.id);
                  handleOpenChange(false);
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border transition-colors",
                  mobile ? "min-h-8 px-3 text-xs" : "px-2 py-0.5 text-2xs",
                  isActive
                    ? "border-primary/40 bg-primary/10 font-medium text-primary"
                    : "border-border/70 bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{t("guide.chapterPass", { n: passNumber })}</span>
                {run.steps.length > 1 && (
                  <span className="tabular-nums opacity-75">({run.steps.length})</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const switcherButton = (
    <button
      type="button"
      data-testid="guide-chapter-switcher"
      aria-label={t("guide.switchChapter")}
      onClick={mobile ? () => handleOpenChange(true) : undefined}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-left text-xs transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        mobile ? "min-h-8 py-1.5" : "py-1",
      )}
    >
      <Tip label={activeFullPath} side="bottom" overflowOnly={activeAncestors.length === 0}>
        <span className="min-w-0 truncate font-medium text-foreground">
          {activeRun.chapterTitle}
        </span>
      </Tip>
      {activePassNumber !== null ? (
        <span
          data-testid="guide-chapter-pass-badge"
          className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground"
        >
          {t("guide.chapterPass", { n: activePassNumber })}
        </span>
      ) : activeRun.isReread ? (
        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
          {t("guide.chapterReread")}
        </span>
      ) : null}
      {totalRuns > 1 && (
        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
          {activeRunIndex + 1}/{totalRuns}
        </span>
      )}
      <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );

  const switcherContent = (
    <div className={cn(mobile && "px-4 pt-1 pb-5")}>
      <div className="mb-2 flex items-center gap-1">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden
          />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={t("guide.searchPlaceholder")}
            aria-label={t("guide.searchPlaceholder")}
            data-testid="guide-chapter-search"
            className={cn(
              "w-full rounded-lg border border-border/70 bg-background pr-8 pl-8 text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              mobile ? "h-10 rounded-xl text-sm" : "h-8 text-xs",
            )}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className={cn(
                "absolute right-1.5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground",
                mobile ? "h-7 w-7" : "h-5 w-5",
              )}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {!trimmedQuery && chapterTree.hasHierarchy && (
          <div className="flex shrink-0 items-center">
            <Tip label={t("toc.expandAll")}>
              <Button
                type="button"
                size={mobile ? "icon-sm" : "icon-xs"}
                variant="ghost"
                aria-label={t("toc.expandAll")}
                data-testid="guide-chapter-expand-all"
                onClick={expandAll}
                className="text-muted-foreground hover:text-foreground"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip label={t("toc.collapseAll")}>
              <Button
                type="button"
                size={mobile ? "icon-sm" : "icon-xs"}
                variant="ghost"
                aria-label={t("toc.collapseAll")}
                data-testid="guide-chapter-collapse-all"
                onClick={collapseAll}
                className="text-muted-foreground hover:text-foreground"
              >
                <ChevronsDownUp className="h-3.5 w-3.5" />
              </Button>
            </Tip>
          </div>
        )}
      </div>

      <div
        ref={listRef}
        className={cn("space-y-2 overflow-y-auto pr-0.5", mobile ? "max-h-[58vh]" : "max-h-80")}
      >
        {!trimmedQuery ? (
          <div className="space-y-0.5">{visibleTreeNodes.map(renderTreeNode)}</div>
        ) : matchingRuns.length === 0 && searchHits.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {t("guide.searchEmpty")}
          </p>
        ) : (
          <>
            {matchingRuns.length > 0 && (
              <div className="space-y-0.5">
                <p className="px-2 pt-0.5 text-2xs font-medium text-muted-foreground">
                  {t("guide.searchChaptersSection")}
                </p>
                {matchingRuns.map((run) => {
                  const ancestors = chapterTree.ancestorsByChapter.get(run.chapterIndex) ?? [];
                  const breadcrumb = ancestors.length > 0 ? ancestors.join(" › ") : null;
                  const navKey = `run:${run.id}`;
                  const isHighlighted = highlightedKey === navKey;
                  const isActive = run.id === activeRun.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      data-testid="guide-search-chapter"
                      data-highlighted={isHighlighted ? "true" : undefined}
                      onClick={() => {
                        onSelectRun(run.id);
                        handleOpenChange(false);
                      }}
                      onMouseEnter={() => setHighlightedKey(navKey)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 text-left transition-colors",
                        mobile ? "min-h-11 rounded-xl px-3 py-2 text-sm" : "py-1.5 text-xs",
                        isActive
                          ? "bg-primary/10 font-medium text-primary"
                          : isHighlighted
                            ? "bg-foreground/6 text-foreground"
                            : "text-foreground/90 hover:bg-foreground/5",
                      )}
                    >
                      <BookOpen className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1">
                        {breadcrumb && (
                          <span className="block truncate text-2xs font-normal text-muted-foreground">
                            {breadcrumb}
                          </span>
                        )}
                        <span className="block truncate">{run.chapterTitle}</span>
                      </span>
                      {run.isReread && (
                        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                          {t("guide.chapterReread")}
                        </span>
                      )}
                      {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            )}

            {searchHits.length > 0 && (
              <div className="space-y-0.5">
                <p className="px-2 pt-1 text-2xs font-medium text-muted-foreground">
                  {t("guide.searchMatchesSection")}
                </p>
                {searchHits.map((hit) => {
                  const navKey = `hit:${hit.id}`;
                  const isHighlighted = highlightedKey === navKey;
                  return (
                    <button
                      key={hit.id}
                      type="button"
                      data-testid="guide-search-hit"
                      data-highlighted={isHighlighted ? "true" : undefined}
                      onClick={() => {
                        onJumpToHit(hit);
                        handleOpenChange(false);
                      }}
                      onMouseEnter={() => setHighlightedKey(navKey)}
                      className={cn(
                        "flex w-full flex-col gap-0.5 rounded-lg px-2 text-left transition-colors",
                        mobile ? "min-h-11 rounded-xl px-3 py-2" : "py-1.5",
                        isHighlighted ? "bg-foreground/6" : "hover:bg-foreground/5",
                      )}
                    >
                      <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                        {hit.kind === "question" ? (
                          <MessageSquare className="h-3 w-3 shrink-0" aria-hidden />
                        ) : (
                          <BookOpen className="h-3 w-3 shrink-0" aria-hidden />
                        )}
                        <span className="truncate">{hit.chapterTitle}</span>
                      </span>
                      <span className={cn("line-clamp-2 text-foreground", mobile ? "text-sm" : "text-xs")}>
                        {hit.snippet}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-testid="guide-chapter-bar"
      aria-label={t("guide.chapterBarLabel")}
      className={cn(
        "flex shrink-0 items-center gap-1 border-b border-border/60 bg-background/85 backdrop-blur-xs",
        compact ? "px-2 py-1" : "px-3 py-1.5",
      )}
    >
      {totalRuns > 1 && (
        <Tip label={prevRun ? `${t("guide.prevChapter")}: ${prevRun.chapterTitle}` : t("guide.prevChapter")}>
          <Button
            type="button"
            size={mobile ? "icon-sm" : "icon-xs"}
            variant="ghost"
            disabled={!prevRun}
            aria-label={t("guide.prevChapter")}
            onClick={() => prevRun && onSelectRun(prevRun.id)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className={mobile ? "h-4 w-4" : "h-3.5 w-3.5"} />
          </Button>
        </Tip>
      )}

      {mobile ? (
        <>
          {switcherButton}
          <MobileSheet open={open} onOpenChange={handleOpenChange} title={t("guide.switchChapter")}>
            {switcherContent}
          </MobileSheet>
        </>
      ) : (
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>{switcherButton}</PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="w-96 max-w-[calc(100vw-2rem)] p-2"
          >
            {switcherContent}
          </PopoverContent>
        </Popover>
      )}

      {totalRuns > 1 && (
        <Tip label={nextRun ? `${t("guide.nextChapter")}: ${nextRun.chapterTitle}` : t("guide.nextChapter")}>
          <Button
            type="button"
            size={mobile ? "icon-sm" : "icon-xs"}
            variant="ghost"
            disabled={!nextRun}
            aria-label={t("guide.nextChapter")}
            onClick={() => nextRun && onSelectRun(nextRun.id)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className={mobile ? "h-4 w-4" : "h-3.5 w-3.5"} />
          </Button>
        </Tip>
      )}

      {isViewingHistory && latestRun && (
        <Tip label={t("guide.backToLatestTip", { title: latestRun.chapterTitle })}>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            data-testid="guide-jump-latest"
            onClick={onJumpLatest}
            className={cn(
              "ml-0.5 shrink-0 gap-1 rounded-full bg-primary/10 px-2 text-2xs font-medium text-primary hover:bg-primary/15",
              mobile ? "h-7 px-2.5" : "h-6",
            )}
          >
            <ArrowDownToLine className="h-3 w-3" aria-hidden />
            <span>{t("guide.backToLatest")}</span>
          </Button>
        </Tip>
      )}
    </div>
  );
}

interface GuideChapterFooterProps {
  prevRun: GuideChapterRun | null;
  nextRun: GuideChapterRun | null;
  mobile?: boolean;
  onSelectRun: (runId: string) => void;
}

/**
 * End-of-chapter sequential footer inside the scroll viewport so finishing a
 * history chapter flows straight into the next without reaching back to the bar.
 */
export function GuideChapterFooter({
  prevRun,
  nextRun,
  mobile = false,
  onSelectRun,
}: GuideChapterFooterProps) {
  const { t } = useT();
  if (!prevRun && !nextRun) return null;

  return (
    <nav
      data-testid="guide-chapter-footer"
      aria-label={t("guide.chapterBarLabel")}
      className="flex items-stretch justify-between gap-2 border-t border-border/60 pt-4 pb-1"
    >
      {prevRun ? (
        <button
          type="button"
          onClick={() => onSelectRun(prevRun.id)}
          className={cn(
            "group flex min-w-0 max-w-[48%] items-center gap-2 rounded-xl border border-border/60 bg-muted/20 px-3 py-2 text-left transition-colors hover:border-border hover:bg-muted/40",
            mobile && "min-h-12 active:bg-muted/50",
          )}
        >
          <ChevronLeft
            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5"
            aria-hidden
          />
          <span className="min-w-0">
            <span className="block text-2xs text-muted-foreground">{t("guide.prevChapter")}</span>
            <span className="block truncate text-xs font-medium text-foreground">
              {prevRun.chapterTitle}
            </span>
          </span>
        </button>
      ) : (
        <span />
      )}

      {nextRun && (
        <button
          type="button"
          onClick={() => onSelectRun(nextRun.id)}
          className={cn(
            "group ml-auto flex min-w-0 max-w-[48%] items-center justify-end gap-2 rounded-xl border border-border/60 bg-muted/20 px-3 py-2 text-right transition-colors hover:border-border hover:bg-muted/40",
            mobile && "min-h-12 active:bg-muted/50",
          )}
        >
          <span className="min-w-0">
            <span className="block text-2xs text-muted-foreground">{t("guide.nextChapter")}</span>
            <span className="block truncate text-xs font-medium text-foreground">
              {nextRun.chapterTitle}
            </span>
          </span>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </button>
      )}
    </nav>
  );
}
