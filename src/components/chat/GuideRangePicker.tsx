import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, Search, X } from "lucide-react";
import { CHAPTER_PART_CHARS, guideParagraphsBefore, isGuideParagraph } from "@/agent/book/book-content";
import type { GuideOutline, GuideOutlineChapter, GuideOutlineChapterBlocks } from "@/agent/runtime/guide";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MobileSheet } from "@/mobile/MobileSheet";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { GuideStep } from "@/types/agent";
import { paragraphsLabel, positionTitle } from "./GuideBar";

/** A step longer than this many characters gets a warning. */
const LONG_STEP_CHARS = 2 * CHAPTER_PART_CHARS;
/** Threshold at which the visual length meter reaches 100%. */
const METER_MAX_CHARS = 3 * CHAPTER_PART_CHARS;
/** Show the chapter filter input when at least this many chapters remain. */
const SEARCH_THRESHOLD = 10;

interface PickedEnd {
  chapterIndex: number;
  block: number;
}

interface GuideRangePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The next step; the picked range starts where it starts. */
  step: GuideStep;
  /** All remaining chapters from the step's start to the Book's end. */
  loadOutline: () => Promise<GuideOutline>;
  /** Lazily loads a single chapter's blocks when the reader expands it. */
  loadChapterBlocks?: (chapterIndex: number) => Promise<GuideOutlineChapterBlocks | null>;
  onPick: (to: PickedEnd) => void;
  mobile?: boolean;
}

interface QuickPreset {
  id: string;
  label: string;
  chars: number;
  target: PickedEnd;
}

type TreeRow =
  | {
      kind: "group";
      key: string;
      label: string;
      depth: number;
      firstIdx: number;
      lastIdx: number;
      targetChapter: GuideOutlineChapter;
    }
  | {
      kind: "chapter";
      key: string;
      chapter: GuideOutlineChapter;
      idx: number;
    };

function chapterLastBlock(chapter: GuideOutlineChapter): number {
  if (typeof chapter.lastBlock === "number") return chapter.lastBlock;
  return chapter.firstBlock + Math.max(0, (chapter.blocks?.length ?? 1) - 1);
}

function chapterTotalChars(chapter: GuideOutlineChapter): number {
  if (typeof chapter.totalChars === "number") return chapter.totalChars;
  return chapter.blocks?.reduce((sum, block) => sum + block.chars, 0) ?? 0;
}

/** The last block of the section a heading at `index` (of `chapter.blocks`) opens. */
function sectionEnd(chapter: GuideOutlineChapter, index: number): number {
  const blocks = chapter.blocks ?? [];
  const level = blocks[index]?.heading ?? 0;
  for (let next = index + 1; next < blocks.length; next += 1) {
    const heading = blocks[next].heading;
    if (heading > 0 && heading <= level) return chapter.firstBlock + next - 1;
  }
  return chapter.firstBlock + Math.max(0, blocks.length - 1);
}

/** Characters inside the section opened by the heading at `index`. */
function sectionChars(chapter: GuideOutlineChapter, index: number): number {
  const blocks = chapter.blocks ?? [];
  const lastIndex = sectionEnd(chapter, index) - chapter.firstBlock;
  let total = 0;
  for (let i = index; i <= Math.min(lastIndex, blocks.length - 1); i += 1) {
    total += blocks[i].chars;
  }
  return total;
}

const compact = (text: string) => text.replace(/\s+/g, "");

/**
 * The headings (indexes into `chapter.blocks`) that only repeat the chapter's
 * own row: the opening headings that together spell its title (e.g. "第一章"
 * then "火车站"), and any heading that reads as the title. Whitespace aside.
 */
function titleHeadings(chapter: GuideOutlineChapter): Set<number> {
  const blocks = chapter.blocks ?? [];
  const title = compact(chapter.chapterTitle ?? "");
  const repeats = new Set<number>();
  if (!title) return repeats;
  blocks.forEach((block, index) => {
    if (block.heading > 0 && compact(block.snippet) === title) repeats.add(index);
  });
  if (chapter.firstBlock > 0) return repeats;
  let spelled = "";
  const opening: number[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.kind === "blank") continue;
    if (block.heading === 0) break;
    spelled += compact(block.snippet);
    opening.push(index);
    if (spelled === title) opening.forEach((heading) => repeats.add(heading));
    if (!title.startsWith(spelled)) break;
  }
  return repeats;
}

/** The paragraphs (1-based, as the reader counts them) of `chapter` up to block `block` of the chapter, at least 1. */
function paragraphThrough(chapter: GuideOutlineChapter, block: number): number {
  const blocks = chapter.blocks ?? [];
  return Math.max(1, chapter.paragraphsBefore + guideParagraphsBefore(blocks, block - chapter.firstBlock + 1));
}

/** Whether block `block` of chapter `chapterIndex` comes at or before `end`. */
function upTo(end: PickedEnd | null, chapterIndex: number, block: number): boolean {
  return !!end && (chapterIndex < end.chapterIndex || (chapterIndex === end.chapterIndex && block <= end.block));
}

/** Compact character count badge (e.g. `3.2k 字` / `1.4万字` in zh, `3.2k` in en). */
function formatCompactChars(count: number, locale: string): string {
  const isZh = locale.toLowerCase().startsWith("zh");
  if (isZh) {
    if (count >= 10_000) {
      const wan = (count / 10_000).toFixed(count >= 100_000 ? 0 : 1).replace(/\.0$/, "");
      return `${wan}万字`;
    }
    if (count >= 1_000) {
      const k = (count / 1_000).toFixed(1).replace(/\.0$/, "");
      return `${k}k 字`;
    }
    return `${count} 字`;
  }
  if (count >= 1_000) {
    const k = (count / 1_000).toFixed(count >= 100_000 ? 0 : 1).replace(/\.0$/, "");
    return `${k}k`;
  }
  return `${count}`;
}

interface ChapterDisplayMeta {
  /** Ancestor path for tree grouping: for a parent with opening prose before child sections, includes its own title. */
  effectiveAncestors: string[];
  /** Indentation depth in the picker tree. */
  effectiveDepth: number;
  /** True when this entry holds a parent chapter's opening prose immediately preceding its child TOC entries. */
  isParentLead: boolean;
}

function cleanAncestors(ancestors?: readonly string[]): string[] {
  return (ancestors ?? []).map((item) => item.trim()).filter(Boolean);
}

function sameAncestorsPrefix(left: readonly string[], right: readonly string[], length: number): boolean {
  if (left.length < length || right.length < length) return false;
  for (let i = 0; i < length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function buildChapterDisplayMeta(chapters: readonly GuideOutlineChapter[]): ChapterDisplayMeta[] {
  const rawAncestors = chapters.map((chapter) => cleanAncestors(chapter.ancestors));
  return chapters.map((chapter, idx) => {
    const ownAncestors = rawAncestors[idx];
    const ownTitle = (chapter.chapterTitle ?? "").trim();
    const selfPath = ownTitle ? [...ownAncestors, ownTitle] : ownAncestors;
    const nextAncestors = idx + 1 < chapters.length ? rawAncestors[idx + 1] : undefined;
    const isParentLead = Boolean(
      ownTitle &&
        nextAncestors &&
        sameAncestorsPrefix(nextAncestors, selfPath, selfPath.length),
    );
    const effectiveAncestors = isParentLead ? selfPath : ownAncestors;
    const baseDepth = chapter.depth ?? ownAncestors.length;
    const effectiveDepth = isParentLead
      ? Math.max(baseDepth + 1, effectiveAncestors.length)
      : baseDepth;
    return { effectiveAncestors, effectiveDepth, isParentLead };
  });
}

/**
 * The "Read to…" picker of a Guided session: a collapsible chapter tree from
 * the Guide cursor to the end of the Book. Tapping a chapter selects up to its
 * end in one tap (making multi-chapter selection effortless); expanding a
 * chapter lazily reveals its sections and paragraphs for fine-grained stops.
 */
export function GuideRangePicker({
  open,
  onOpenChange,
  step,
  loadOutline,
  loadChapterBlocks,
  onPick,
  mobile = false,
}: GuideRangePickerProps) {
  const { t, locale } = useT();
  const [chapters, setChapters] = useState<GuideOutlineChapter[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [end, setEnd] = useState<PickedEnd | null>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [showAllParagraphs, setShowAllParagraphs] = useState<Record<number, boolean>>({});
  const [loadingChapters, setLoadingChapters] = useState<Record<number, boolean>>({});
  const [chapterErrors, setChapterErrors] = useState<Record<number, string>>({});
  const [search, setSearch] = useState("");
  const loadId = useRef(0);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const load = useCallback(async () => {
    const id = ++loadId.current;
    setLoading(true);
    setError(null);
    try {
      const outline = await loadOutline();
      if (id !== loadId.current) return;
      setChapters(outline.chapters);
      // When only a single chapter remains, auto-expand it so sections/paragraphs are immediately reachable.
      if (outline.chapters.length === 1) {
        setExpanded({ [outline.chapters[0].chapterIndex]: true });
      }
    } catch (cause) {
      if (id === loadId.current) setError(String(cause));
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }, [loadOutline]);

  useEffect(() => {
    if (!open) return;
    setChapters([]);
    setEnd(null);
    setExpanded({});
    setShowAllParagraphs({});
    setLoadingChapters({});
    setChapterErrors({});
    setSearch("");
    void load();
    return () => {
      loadId.current += 1;
    };
  }, [open, step, load]);

  const fetchChapterBlocks = useCallback(
    async (chapterIndex: number) => {
      if (!loadChapterBlocks) return;
      const id = loadId.current;
      setLoadingChapters((prev) => ({ ...prev, [chapterIndex]: true }));
      setChapterErrors((prev) => {
        if (!(chapterIndex in prev)) return prev;
        const next = { ...prev };
        delete next[chapterIndex];
        return next;
      });
      try {
        const result = await loadChapterBlocks(chapterIndex);
        if (id !== loadId.current || !result) return;
        setChapters((current) =>
          current.map((chapter) =>
            chapter.chapterIndex === chapterIndex
              ? {
                  ...chapter,
                  firstBlock: result.firstBlock,
                  paragraphsBefore: result.paragraphsBefore,
                  totalChars: result.totalChars,
                  blocks: result.blocks,
                }
              : chapter,
          ),
        );
      } catch (cause) {
        if (id === loadId.current) {
          setChapterErrors((prev) => ({ ...prev, [chapterIndex]: String(cause) }));
        }
      } finally {
        if (id === loadId.current) {
          setLoadingChapters((prev) => {
            if (!prev[chapterIndex]) return prev;
            const next = { ...prev };
            delete next[chapterIndex];
            return next;
          });
        }
      }
    },
    [loadChapterBlocks],
  );

  const toggleExpand = useCallback(
    (chapter: GuideOutlineChapter) => {
      const chapterIndex = chapter.chapterIndex;
      setExpanded((prev) => {
        const nextOpen = !prev[chapterIndex];
        if (nextOpen && chapter.blocks === undefined && !loadingChapters[chapterIndex]) {
          void fetchChapterBlocks(chapterIndex);
        }
        return { ...prev, [chapterIndex]: nextOpen };
      });
    },
    [fetchChapterBlocks, loadingChapters],
  );

  const selectEnd = useCallback((target: PickedEnd, scrollIntoView = false) => {
    setEnd(target);
    if (scrollIntoView) {
      const node = rowRefs.current.get(target.chapterIndex);
      if (node && typeof node.scrollIntoView === "function") {
        node.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }, []);

  const endIdx = useMemo(
    () => (end ? chapters.findIndex((chapter) => chapter.chapterIndex === end.chapterIndex) : -1),
    [chapters, end],
  );
  const endChapter = endIdx >= 0 ? chapters[endIdx] : undefined;
  const selectedChapterCount = endIdx >= 0 ? endIdx + 1 : 0;

  const chars = useMemo(() => {
    if (!end || endIdx < 0) return 0;
    let total = 0;
    for (let i = 0; i <= endIdx; i += 1) {
      const chapter = chapters[i];
      if (i < endIdx || end.block >= chapterLastBlock(chapter)) {
        total += chapterTotalChars(chapter);
      } else if (chapter.blocks) {
        for (let b = 0; b < chapter.blocks.length; b += 1) {
          if (chapter.firstBlock + b <= end.block) total += chapter.blocks[b].chars;
        }
      } else {
        total += chapterTotalChars(chapter);
      }
    }
    return total;
  }, [chapters, end, endIdx]);

  const chapterMeta = useMemo(() => buildChapterDisplayMeta(chapters), [chapters]);

  const presets = useMemo<QuickPreset[]>(() => {
    if (chapters.length === 0) return [];
    const result: QuickPreset[] = [];
    const seen = new Set<number>();
    const cumChars: number[] = [];
    let running = 0;
    for (const chapter of chapters) {
      running += chapterTotalChars(chapter);
      cumChars.push(running);
    }

    const push = (id: string, label: string, idx: number) => {
      const targetChapter = chapters[idx];
      if (!targetChapter || seen.has(targetChapter.chapterIndex)) return;
      seen.add(targetChapter.chapterIndex);
      result.push({
        id,
        label,
        chars: cumChars[idx],
        target: { chapterIndex: targetChapter.chapterIndex, block: chapterLastBlock(targetChapter) },
      });
    };

    push(
      "this-chapter",
      chapterMeta[0]?.isParentLead ? t("chat.guide.pickOpeningPreset") : t("chat.guide.pickChapter"),
      0,
    );

    if (chapters.length >= 2) {
      push("two-chapters", t("chat.guide.pickPresetChapters", { count: 2 }), 1);
    }

    if (chapters.length >= 3) {
      let comfortIdx = -1;
      for (let i = 2; i < Math.min(chapters.length, 8); i += 1) {
        if (cumChars[i] <= CHAPTER_PART_CHARS) comfortIdx = i;
        else break;
      }
      const targetIdx = comfortIdx >= 2 ? comfortIdx : 2;
      push(
        `multi-${targetIdx + 1}`,
        t("chat.guide.pickPresetChapters", { count: targetIdx + 1 }),
        targetIdx,
      );
    }

    const firstGroup = chapterMeta[0]?.effectiveAncestors[0];
    if (firstGroup) {
      let groupEndIdx = 0;
      while (
        groupEndIdx + 1 < chapters.length &&
        chapterMeta[groupEndIdx + 1]?.effectiveAncestors[0] === firstGroup
      ) {
        groupEndIdx += 1;
      }
      if (groupEndIdx > 0) {
        push("this-group", t("chat.guide.pickPresetGroup", { title: firstGroup }), groupEndIdx);
      }
    }

    return result;
  }, [chapterMeta, chapters, t]);

  const normalizedSearch = search.trim().toLowerCase();

  const treeRows = useMemo<TreeRow[]>(() => {
    const rows: TreeRow[] = [];
    if (normalizedSearch) {
      const openingLabel = t("chat.guide.pickOpening").toLowerCase();
      chapters.forEach((chapter, idx) => {
        const meta = chapterMeta[idx];
        const title = positionTitle(chapter).toLowerCase();
        const ancestorText = (meta?.effectiveAncestors ?? []).join(" ").toLowerCase();
        if (
          title.includes(normalizedSearch) ||
          ancestorText.includes(normalizedSearch) ||
          (meta?.isParentLead && openingLabel.includes(normalizedSearch))
        ) {
          rows.push({ kind: "chapter", key: `ch-${chapter.chapterIndex}`, chapter, idx });
        }
      });
      return rows;
    }

    let prevAncestors: string[] = [];
    chapters.forEach((chapter, idx) => {
      const ancestors = chapterMeta[idx]?.effectiveAncestors ?? [];
      let common = 0;
      while (
        common < prevAncestors.length &&
        common < ancestors.length &&
        prevAncestors[common] === ancestors[common]
      ) {
        common += 1;
      }
      for (let level = common; level < ancestors.length; level += 1) {
        const prefix = ancestors.slice(0, level + 1);
        let lastIdx = idx;
        while (lastIdx + 1 < chapters.length) {
          const nextAncestors = chapterMeta[lastIdx + 1]?.effectiveAncestors ?? [];
          if (sameAncestorsPrefix(nextAncestors, prefix, prefix.length)) {
            lastIdx += 1;
          } else {
            break;
          }
        }
        rows.push({
          kind: "group",
          key: `grp-${idx}-${level}-${prefix.join("/")}`,
          label: ancestors[level],
          depth: level,
          firstIdx: idx,
          lastIdx,
          targetChapter: chapters[lastIdx],
        });
      }
      rows.push({ kind: "chapter", key: `ch-${chapter.chapterIndex}`, chapter, idx });
      prevAncestors = ancestors;
    });

    return rows;
  }, [chapterMeta, chapters, normalizedSearch, t]);

  const format = (count: number) => count.toLocaleString(locale);
  const start = chapters[0];

  const hintText = start
    ? start.firstBlock > 0
      ? t("chat.guide.pickHint", {
          title: positionTitle(start),
          where: paragraphsLabel(start.paragraphsBefore + 1, start.paragraphsBefore + 1),
        })
      : t("chat.guide.pickHintStart", { title: positionTitle(start) })
    : t("chat.guide.pickLoading");

  const isEndAtChapterEnd = Boolean(end && endChapter && end.block >= chapterLastBlock(endChapter));
  const meterPct = Math.min(100, Math.max(4, Math.round((chars / METER_MAX_CHARS) * 100)));
  const lengthZone: "normal" | "medium" | "long" =
    chars > LONG_STEP_CHARS ? "long" : chars > CHAPTER_PART_CHARS ? "medium" : "normal";

  const presetStrip = presets.length > 1 && (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1.5",
        mobile ? "overflow-x-auto px-5 pb-2 no-scrollbar" : "flex-wrap",
      )}
    >
      {presets.map((preset) => {
        const active =
          end?.chapterIndex === preset.target.chapterIndex && end.block === preset.target.block;
        return (
          <button
            key={preset.id}
            type="button"
            aria-pressed={active}
            onClick={() => selectEnd(preset.target, true)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
              mobile ? "h-8" : "h-7",
              active
                ? "border-primary/50 bg-primary/10 font-medium text-primary"
                : "border-border/70 bg-background text-foreground/85 hover:bg-accent",
            )}
          >
            <span className="max-w-[10rem] truncate">{preset.label}</span>
            <span className="text-2xs tabular-nums text-muted-foreground">
              {formatCompactChars(preset.chars, locale)}
            </span>
          </button>
        );
      })}
    </div>
  );

  const searchBar = chapters.length >= SEARCH_THRESHOLD && (
    <div className={cn("relative shrink-0", mobile ? "px-5 pb-2" : "")}>
      <Search
        className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
        style={{ left: mobile ? "1.875rem" : "0.625rem" }}
        aria-hidden
      />
      <input
        type="text"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t("chat.guide.pickSearchPlaceholder")}
        aria-label={t("chat.guide.pickSearchPlaceholder")}
        className={cn(
          "w-full rounded-lg border border-border/70 bg-background pl-8 pr-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none",
          mobile ? "h-9" : "h-8",
        )}
      />
      {search && (
        <button
          type="button"
          onClick={() => setSearch("")}
          aria-label={t("chat.guide.pickClearSearch")}
          className="absolute top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
          style={{ right: mobile ? "1.625rem" : "0.375rem" }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );

  const listContent = (
    <div className={cn("-mx-1 min-h-0 flex-1 overflow-y-auto px-1", mobile && "mx-0 px-4")}>
      {loading && chapters.length === 0 && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("chat.guide.pickLoading")}</span>
        </div>
      )}

      {!loading && chapters.length > 0 && treeRows.length === 0 && (
        <div className="py-8 text-center text-xs text-muted-foreground">
          {t("chat.guide.pickSearchEmpty")}
        </div>
      )}

      <div className="space-y-0.5 pb-1">
        {treeRows.map((row) => {
          if (row.kind === "group") {
            const targetLastBlock = chapterLastBlock(row.targetChapter);
            const isGroupEnd =
              end?.chapterIndex === row.targetChapter.chapterIndex && end.block === targetLastBlock;
            const groupInRange = endIdx >= 0 && row.firstIdx <= endIdx;
            return (
              <div
                key={row.key}
                className="pt-1.5 first:pt-0"
                style={{ paddingLeft: `${Math.min(row.depth, 2) * 12}px` }}
              >
                <button
                  type="button"
                  onClick={() =>
                    selectEnd({
                      chapterIndex: row.targetChapter.chapterIndex,
                      block: targetLastBlock,
                    })
                  }
                  className={cn(
                    "group flex w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs font-semibold transition-colors hover:bg-accent/70",
                    mobile ? "min-h-9 py-1.5" : "py-1",
                    isGroupEnd
                      ? "bg-primary/10 text-primary"
                      : groupInRange
                        ? "text-foreground"
                        : "text-muted-foreground",
                  )}
                >
                  <span className="min-w-0 truncate">{row.label}</span>
                  <span className="shrink-0 text-2xs font-normal text-muted-foreground opacity-80 group-hover:opacity-100">
                    {t("chat.guide.pickGroup")}
                  </span>
                </button>
              </div>
            );
          }

          const { chapter, idx } = row;
          const meta = chapterMeta[idx];
          const lastBlock = chapterLastBlock(chapter);
          const totalChars = chapterTotalChars(chapter);
          const inRange = endIdx >= 0 && idx <= endIdx;
          const isEndChapter = endIdx === idx;
          const isEndWhole = isEndChapter && end!.block >= lastBlock;
          const isEndMid = isEndChapter && !isEndWhole;
          const isExpanded = Boolean(expanded[chapter.chapterIndex]);
          const isChapterLoading = Boolean(loadingChapters[chapter.chapterIndex]);
          const chapterError = chapterErrors[chapter.chapterIndex];
          const indentPx = normalizedSearch
            ? 0
            : Math.min(meta?.effectiveDepth ?? chapter.depth ?? chapter.ancestors?.length ?? 0, 3) * 12;
          const baseTitle = positionTitle(chapter);
          const rowLabel = meta?.isParentLead ? t("chat.guide.pickOpening") : baseTitle;
          const fullTitle = meta?.isParentLead ? `${baseTitle} · ${rowLabel}` : baseTitle;
          const searchAncestors = meta?.effectiveAncestors ?? [];
          const compactChars = formatCompactChars(totalChars, locale);
          const charBadge =
            idx === 0 && chapter.firstBlock > 0
              ? t("chat.guide.pickRemainingChars", { chars: compactChars })
              : compactChars;

          // Build expanded block list (headings-first with optional paragraph drill-down)
          const blocks = chapter.blocks;
          let expandedBody: React.ReactNode = null;
          if (isExpanded) {
            if (isChapterLoading && !blocks) {
              expandedBody = (
                <div className="flex items-center gap-1.5 py-2 pl-7 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{t("chat.guide.pickLoading")}</span>
                </div>
              );
            } else if (chapterError && !blocks) {
              expandedBody = (
                <div className="flex items-center justify-between gap-2 py-2 pl-7 pr-2 text-xs text-destructive">
                  <span className="min-w-0 truncate">{chapterError}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => void fetchChapterBlocks(chapter.chapterIndex)}
                  >
                    {t("chat.guide.pickRetry")}
                  </Button>
                </div>
              );
            } else if (blocks) {
              const repeats = titleHeadings(chapter);
              const visibleHeadings: Array<{ index: number; block: (typeof blocks)[number]; endBlock: number; chars: number }> = [];
              let paragraphCount = 0;
              blocks.forEach((block, blockIdx) => {
                if (isGuideParagraph(block)) paragraphCount += 1;
                if (block.kind === "blank" || repeats.has(blockIdx)) return;
                if (block.heading > 0) {
                  visibleHeadings.push({
                    index: blockIdx,
                    block,
                    endBlock: sectionEnd(chapter, blockIdx),
                    chars: sectionChars(chapter, blockIdx),
                  });
                }
              });

              const selectedMatchesHeading =
                isEndMid && visibleHeadings.some((item) => item.endBlock === end!.block);
              const showingAll =
                visibleHeadings.length === 0 ||
                Boolean(showAllParagraphs[chapter.chapterIndex]) ||
                (isEndMid && !selectedMatchesHeading);

              if (!showingAll) {
                const minHeadingLevel = visibleHeadings.reduce(
                  (min, item) => Math.min(min, item.block.heading),
                  visibleHeadings[0].block.heading,
                );
                expandedBody = (
                  <div className="mb-1.5 ml-5 border-l border-border/60 pl-2 pt-0.5">
                    <ol className="space-y-0.5">
                      {visibleHeadings.map((item) => {
                        const number = chapter.firstBlock + item.index;
                        const itemInRange = upTo(end, chapter.chapterIndex, item.endBlock);
                        const itemIsEnd =
                          end?.chapterIndex === chapter.chapterIndex && end.block === item.endBlock;
                        const levelOffset = Math.min(Math.max(0, item.block.heading - minHeadingLevel), 2) * 10;
                        return (
                          <li key={number}>
                            <button
                              type="button"
                              style={{ paddingLeft: `${8 + levelOffset}px` }}
                              className={cn(
                                "flex w-full items-baseline gap-2 rounded-md pr-2 text-left text-xs transition-colors hover:bg-accent",
                                mobile ? "min-h-10 py-2" : "py-1.5",
                                itemInRange && "bg-primary/[0.06]",
                                itemIsEnd && "bg-primary/12 font-medium text-primary ring-1 ring-inset ring-primary/35",
                              )}
                              onClick={() =>
                                selectEnd({ chapterIndex: chapter.chapterIndex, block: item.endBlock })
                              }
                            >
                              <span className="min-w-0 flex-1 truncate font-medium">
                                {item.block.snippet}
                              </span>
                              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                                {formatCompactChars(item.chars, locale)} · {t("chat.guide.pickSection")}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                    {paragraphCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setShowAllParagraphs((prev) => ({ ...prev, [chapter.chapterIndex]: true }))
                        }
                        className={cn(
                          "mt-1 rounded-md px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                          mobile ? "min-h-8 py-1.5" : "py-1",
                        )}
                      >
                        {t("chat.guide.pickShowParagraphs", { count: paragraphCount })}
                      </button>
                    )}
                  </div>
                );
              } else {
                let paragraph = chapter.paragraphsBefore;
                expandedBody = (
                  <div className="mb-1.5 ml-5 border-l border-border/60 pl-2 pt-0.5">
                    {visibleHeadings.length > 0 && (
                      <div className="mb-0.5 flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            setShowAllParagraphs((prev) => ({
                              ...prev,
                              [chapter.chapterIndex]: false,
                            }))
                          }
                          className="rounded px-1.5 py-0.5 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {t("chat.guide.pickOnlyHeadings")}
                        </button>
                      </div>
                    )}
                    <ol className="space-y-0.5">
                      {blocks.map((block, blockIdx) => {
                        if (isGuideParagraph(block)) paragraph += 1;
                        if (block.kind === "blank") return null;
                        if (repeats.has(blockIdx)) return null;
                        const number = chapter.firstBlock + blockIdx;
                        const targetBlock = block.heading > 0 ? sectionEnd(chapter, blockIdx) : number;
                        const blockInRange = upTo(end, chapter.chapterIndex, number);
                        const blockIsEnd =
                          end?.chapterIndex === chapter.chapterIndex &&
                          (block.heading > 0 ? end.block === targetBlock : end.block === number);
                        return (
                          <li key={number}>
                            <button
                              type="button"
                              className={cn(
                                "flex w-full items-baseline gap-2 rounded-md px-2 text-left text-xs transition-colors hover:bg-accent",
                                mobile ? "min-h-10 py-2" : "py-1",
                                blockInRange && "bg-primary/[0.06]",
                                blockIsEnd && "bg-primary/12 ring-1 ring-inset ring-primary/35",
                                block.heading > 0 && "mt-1 font-medium",
                              )}
                              onClick={() =>
                                selectEnd({ chapterIndex: chapter.chapterIndex, block: targetBlock })
                              }
                            >
                              <span
                                className={cn(
                                  "min-w-0 flex-1 truncate",
                                  block.heading === 0 && "text-muted-foreground",
                                )}
                              >
                                {block.kind === "image"
                                  ? t("chat.guide.pickImage", { alt: block.snippet })
                                  : block.snippet}
                              </span>
                              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                                {block.heading > 0
                                  ? t("chat.guide.pickSection")
                                  : isGuideParagraph(block)
                                    ? paragraph
                                    : null}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                );
              }
            }
          }

          return (
            <div
              key={row.key}
              ref={(node) => {
                if (node) rowRefs.current.set(chapter.chapterIndex, node);
                else rowRefs.current.delete(chapter.chapterIndex);
              }}
              style={{ paddingLeft: `${indentPx}px` }}
            >
              <div
                className={cn(
                  "flex items-stretch rounded-lg transition-colors",
                  isEndWhole && "bg-primary/12 ring-1 ring-inset ring-primary/35",
                  isEndMid && "bg-primary/[0.08] ring-1 ring-inset ring-primary/25",
                  inRange && !isEndChapter && "bg-primary/[0.05]",
                  !inRange && "hover:bg-accent/70",
                )}
              >
                <button
                  type="button"
                  data-testid={`guide-range-chapter-${chapter.chapterIndex}`}
                  aria-pressed={isEndWhole}
                  onClick={() =>
                    selectEnd({ chapterIndex: chapter.chapterIndex, block: lastBlock })
                  }
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 rounded-l-lg pl-2 pr-1.5 text-left",
                    mobile ? "min-h-11 py-2" : "min-h-9 py-1.5",
                  )}
                >
                  {/* Continuous vertical range indicator */}
                  <span
                    aria-hidden
                    className="relative flex w-4 shrink-0 self-stretch items-center justify-center"
                  >
                    {inRange && idx > 0 && (
                      <span className="absolute top-0 bottom-1/2 w-0.5 bg-primary/70" />
                    )}
                    {inRange && idx < endIdx && (
                      <span className="absolute top-1/2 bottom-0 w-0.5 bg-primary/70" />
                    )}
                    {isEndChapter ? (
                      <span className="relative z-10 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    ) : inRange ? (
                      <span className="relative z-10 h-2.5 w-2.5 rounded-full bg-primary" />
                    ) : (
                      <span className="relative z-10 h-2.5 w-2.5 rounded-full border border-muted-foreground/40 bg-background" />
                    )}
                  </span>

                  <span className="min-w-0 flex-1">
                    {normalizedSearch && searchAncestors.length > 0 && (
                      <span className="block truncate text-2xs text-muted-foreground">
                        {searchAncestors.join(" › ")}
                      </span>
                    )}
                    <span
                      title={fullTitle}
                      className={cn(
                        "block truncate text-sm",
                        isEndChapter || inRange ? "font-medium text-foreground" : "text-foreground/90",
                      )}
                    >
                      {rowLabel}
                    </span>
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5">
                    {isEndMid && blocks && (
                      <span className="rounded bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary">
                        {t("chat.guide.pickThroughParagraph", {
                          where: paragraphsLabel(
                            paragraphThrough(chapter, end!.block),
                            paragraphThrough(chapter, end!.block),
                          ),
                        })}
                      </span>
                    )}
                    <span className="text-2xs tabular-nums text-muted-foreground">
                      {charBadge}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  data-testid={`guide-range-expand-${chapter.chapterIndex}`}
                  aria-expanded={isExpanded}
                  aria-label={
                    isExpanded
                      ? t("chat.guide.pickCollapse", { title: fullTitle })
                      : t("chat.guide.pickExpand", { title: fullTitle })
                  }
                  onClick={() => toggleExpand(chapter)}
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground",
                    mobile ? "w-11" : "w-8",
                  )}
                >
                  {isChapterLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
              </div>
              {expandedBody}
            </div>
          );
        })}
      </div>

      {error && <p className="px-2 py-1 text-xs text-destructive">{error}</p>}
    </div>
  );

  const selectionSummaryText = useMemo(() => {
    if (!end || !endChapter || !start) return t("chat.guide.pickNone");
    const openingLabel = t("chat.guide.pickOpening");
    const displayTitle = (chapter: GuideOutlineChapter, idx: number) => {
      const base = positionTitle(chapter);
      return chapterMeta[idx]?.isParentLead ? `${base} · ${openingLabel}` : base;
    };
    const endTitle = displayTitle(endChapter, endIdx);
    if (selectedChapterCount > 1) {
      const fromTitle = displayTitle(start, 0);
      if (isEndAtChapterEnd) {
        return t("chat.guide.pickSelectedAcross", { from: fromTitle, to: endTitle });
      }
      const where = paragraphsLabel(
        paragraphThrough(endChapter, end.block),
        paragraphThrough(endChapter, end.block),
      );
      return t("chat.guide.pickSelectedAcrossMid", { from: fromTitle, to: endTitle, where });
    }
    if (isEndAtChapterEnd) {
      return t("chat.guide.pickSelectedChapterEnd", { title: endTitle });
    }
    const where = paragraphsLabel(
      paragraphThrough(endChapter, end.block),
      paragraphThrough(endChapter, end.block),
    );
    return t("chat.guide.pickSelected", {
      title: endTitle,
      where,
      chars: t("chat.guide.pickChars", { count: format(chars) }),
    });
  }, [chapterMeta, chars, end, endChapter, endIdx, format, isEndAtChapterEnd, selectedChapterCount, start, t]);

  const summaryBlock = (
    <div className="space-y-1.5 text-xs" aria-live="polite">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 truncate font-medium text-foreground/90">{selectionSummaryText}</p>
        {end && selectedChapterCount > 1 && (
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary">
            {t("chat.guide.pickChapterCount", { count: selectedChapterCount })}
          </span>
        )}
      </div>

      {end && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
            <span className="tabular-nums">
              {t("chat.guide.pickChars", { count: format(chars) })}
            </span>
            <span
              className={cn(
                lengthZone === "long" && "font-medium text-warning",
                lengthZone === "medium" && "text-foreground/75",
              )}
            >
              {lengthZone === "long"
                ? t("chat.guide.pickLengthLong")
                : lengthZone === "medium"
                  ? t("chat.guide.pickLengthMedium")
                  : t("chat.guide.pickLengthNormal")}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none",
                lengthZone === "long"
                  ? "bg-warning"
                  : lengthZone === "medium"
                    ? "bg-warning/75"
                    : "bg-primary/80",
              )}
              style={{ width: `${meterPct}%` }}
            />
          </div>
        </div>
      )}

      {end && chars > LONG_STEP_CHARS && (
        <p className="text-warning">{t("chat.guide.pickLong", { count: format(chars) })}</p>
      )}
    </div>
  );

  const readButtonLabel =
    selectedChapterCount > 1
      ? t("chat.guide.pickReadChapters", { count: selectedChapterCount })
      : t("chat.guide.pickRead");

  if (mobile) {
    return (
      <MobileSheet
        open={open}
        onOpenChange={onOpenChange}
        title={t("chat.guide.pickTitle")}
        className="h-[82vh]"
      >
        <div className="flex h-full min-h-0 flex-col">
          <p className="shrink-0 px-5 pb-2 text-xs text-muted-foreground">{hintText}</p>
          {presetStrip}
          {searchBar}
          {listContent}
          <div className="shrink-0 space-y-2.5 border-t border-border/60 bg-background px-5 py-3">
            {summaryBlock}
            <Button
              size="sm"
              className="h-10 w-full rounded-xl"
              disabled={!end}
              onClick={() => end && onPick(end)}
            >
              {readButtonLabel}
            </Button>
          </div>
        </div>
      </MobileSheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 p-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("chat.guide.pickTitle")}</DialogTitle>
          <DialogDescription>{hintText}</DialogDescription>
        </DialogHeader>

        {presetStrip}
        {searchBar}
        {listContent}
        <div className="border-t border-border/60 pt-2.5">{summaryBlock}</div>

        <DialogFooter className="flex-row justify-end gap-2">
          <Button size="sm" disabled={!end} onClick={() => end && onPick(end)}>
            {readButtonLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
