import { useState } from "react";
import { BookOpen, Layers, ListEnd, Play, SkipForward, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { t as translate, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { isLegacyGuideStep, type GuideContextStats, type GuidePosition, type GuideStep, type RecordedGuideStep } from "@/types/agent";
import type { MessageKey } from "@/locales/zh-CN";

export function positionTitle(position: { chapterIndex: number; chapterTitle?: string }): string {
  return position.chapterTitle ?? translate("chat.guide.chapterFallback", { number: position.chapterIndex + 1 });
}

/** The paragraphs `from` to `to` (1-based, as the reader counts them) of one chapter. */
export function paragraphsLabel(from: number, to: number): string {
  return from >= to
    ? translate("chat.guide.paragraph", { number: from })
    : translate("chat.guide.paragraphs", { from, to });
}

/** The paragraph the reader sees at one end of a step; a step recorded before it was kept counts blocks. */
function endParagraph(position: GuidePosition): number {
  return position.paragraph ?? position.block + 1;
}

/**
 * A step that is a whole part of a chapter, labelled by its part; null
 * for any other range.
 */
function partOfStep(step: RecordedGuideStep): { title: string; index: number; total: number } | null {
  if (isLegacyGuideStep(step)) return { title: positionTitle(step), index: step.part, total: step.totalParts };
  return step.part ? { title: positionTitle(step.from), ...step.part } : null;
}

/** A range step's label: its chapter and paragraphs, or the chapters it runs between. */
function rangeLabel(step: GuideStep, within: MessageKey, across: MessageKey): string {
  const { from, to } = step;
  return from.chapterIndex === to.chapterIndex
    ? translate(within, { title: positionTitle(from), where: paragraphsLabel(endParagraph(from), endParagraph(to)) })
    : translate(across, { from: positionTitle(from), to: positionTitle(to) });
}

/** Label for one sequential part of a chapter split across multiple guided steps. */
export function guideStepPartLabel(title: string, part: number): string {
  return translate("chat.guide.stepLabelPart", { title, part });
}

/** The visible text of a guided step's user message. */
export function guideStepLabel(step: RecordedGuideStep): string {
  const part = partOfStep(step);
  if (!part) {
    const range = step as GuideStep;
    return rangeLabel(range, "chat.guide.rangeLabel", "chat.guide.rangeLabelAcross");
  }
  const { title, index, total } = part;
  return total > 1
    ? translate("chat.guide.stepLabel", { title, part: index + 1, total })
    : translate("chat.guide.stepLabelWhole", { title });
}

/** Where a Guided session stands (the step that reached the Guide cursor), for the Session list. */
export function guidePositionLabel(step: RecordedGuideStep): string {
  const part = partOfStep(step);
  if (!part) {
    const { to } = step as GuideStep;
    return translate("chat.guide.positionBlock", { title: positionTitle(to), where: paragraphsLabel(endParagraph(to), endParagraph(to)) });
  }
  return part.total > 1
    ? translate("chat.guide.position", { title: part.title, part: part.index + 1, total: part.total })
    : part.title;
}

interface GuideBarProps {
  /** The next step; null at the end of the Book, undefined while unknown. */
  nextStep: GuideStep | null | undefined;
  started: boolean;
  disabled: boolean;
  onContinue: () => void;
  onSkip: () => void;
  /** Open the "Read to…" picker. */
  onPick: () => void;
  /** Current sliding-window context stats, when available. */
  contextStats?: GuideContextStats | null;
  /** Manually collapse active context while keeping chapter recaps. */
  onResetContext?: () => void;
  /** Open the interactive Book memory panel (replaces the minimal context popover when provided). */
  onOpenMemory?: () => void;
  /** Compact single-row layout for narrow mobile screens. */
  mobile?: boolean;
  /** Mobile overflow sheet trigger (houses pace, pick range, and skip). */
  onOpenMore?: () => void;
}

function formatCompactTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  return `${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}k`;
}

/** Above the input of a Guided session: the one-tap ways to read on. */
export function GuideBar({
  nextStep,
  started,
  disabled,
  onContinue,
  onSkip,
  onPick,
  contextStats,
  onResetContext,
  onOpenMemory,
  mobile = false,
  onOpenMore,
}: GuideBarProps) {
  const { t } = useT();
  const [contextOpen, setContextOpen] = useState(false);
  if (nextStep === undefined) return null;
  const hasMemorySignal = Boolean(contextStats?.hasLedger || (contextStats?.focusCount ?? 0) > 0 || (contextStats?.recapCount ?? 0) > 0);
  const contextControl = onOpenMemory ? (
    <Tip label={t("guide.memory.open")}>
      <Button
        size="icon-sm"
        variant="ghost"
        data-testid="guide-memory-trigger"
        className={cn(
          "relative shrink-0 rounded-full text-muted-foreground",
          mobile && "h-9 w-9",
        )}
        disabled={disabled}
        onClick={onOpenMemory}
        aria-label={t("guide.memory.open")}
      >
        <Layers className={mobile ? "h-4 w-4" : "h-3.5 w-3.5"} />
        {hasMemorySignal && (
          <span
            aria-hidden
            className={cn(
              "absolute h-1.5 w-1.5 rounded-full bg-primary",
              mobile ? "top-1.5 right-1.5" : "top-1 right-1",
            )}
          />
        )}
      </Button>
    </Tip>
  ) : started && contextStats && onResetContext ? (
    <Popover open={contextOpen} onOpenChange={setContextOpen}>
      <PopoverTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 rounded-full text-muted-foreground"
          disabled={disabled}
          aria-label={t("chat.guide.contextTitle")}
          title={t("chat.guide.contextTitle")}
        >
          <Layers className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-60 space-y-2 p-3 text-xs">
        <p className="font-medium text-foreground">{t("chat.guide.contextTitle")}</p>
        <div className="space-y-1 text-muted-foreground">
          <p>{t("chat.guide.contextRecaps", { count: contextStats.recapCount })}</p>
          <p className="tabular-nums">
            {t("chat.guide.contextWindow", {
              tokens: formatCompactTokens(contextStats.activeTokens),
              target: formatCompactTokens(contextStats.windowTarget),
            })}
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          className="w-full"
          disabled={disabled || contextStats.activeTokens === 0}
          onClick={() => {
            setContextOpen(false);
            onResetContext();
          }}
        >
          {t("chat.guide.contextReset")}
        </Button>
      </PopoverContent>
    </Popover>
  ) : null;
  if (nextStep === null) {
    return (
      <div className="flex items-center justify-center gap-1.5 px-3 pt-1 text-xs text-muted-foreground" role="status">
        <BookOpen className="h-3.5 w-3.5" />
        <span>{t("chat.guide.end")}</span>
        {contextControl}
      </div>
    );
  }
  const title = positionTitle(nextStep.from);
  const part = partOfStep(nextStep);
  const label = !started
    ? t("chat.guide.start", { title })
    : !part
      ? rangeLabel(nextStep, "chat.guide.continueRange", "chat.guide.continueRangeAcross")
      : part.total > 1
        ? t("chat.guide.continue", { title, part: part.index + 1, total: part.total })
        : t("chat.guide.continueWhole", { title });
  if (mobile) {
    return (
      <div className="flex w-full min-w-0 items-center gap-1 px-2.5 pt-0.5">
        <Button
          size="sm"
          shape="pill"
          variant="secondary"
          className="h-9 min-w-0 flex-1 border border-primary-border bg-primary-subtle px-3.5 text-primary hover:bg-primary/15"
          onClick={onContinue}
          disabled={disabled}
        >
          <Play />
          <span className="truncate">{label}</span>
        </Button>
        {contextControl}
        {onOpenMore && (
          <Button
            size="icon-sm"
            variant="ghost"
            data-testid="guide-dock-more"
            className="h-9 w-9 shrink-0 rounded-full text-muted-foreground"
            onClick={onOpenMore}
            disabled={disabled}
            aria-label={t("guide.dockMore")}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-center gap-1">
      <Tip label={label} overflowOnly>
        <Button
          size="sm"
          shape="pill"
          variant="secondary"
          className="min-w-0 border border-primary-border bg-primary-subtle px-3.5 text-primary hover:bg-primary/15"
          onClick={onContinue}
          disabled={disabled}
        >
          <Play />
          <span className="truncate">{label}</span>
        </Button>
      </Tip>
      <Tip label={t("chat.guide.pick")}>
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 rounded-full text-muted-foreground"
          onClick={onPick}
          disabled={disabled}
          aria-label={t("chat.guide.pick")}
        >
          <ListEnd />
        </Button>
      </Tip>
      <Tip label={t("chat.guide.skip")}>
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 rounded-full text-muted-foreground"
          onClick={onSkip}
          disabled={disabled}
          aria-label={t("chat.guide.skip")}
        >
          <SkipForward />
        </Button>
      </Tip>
      {contextControl}
    </div>
  );
}
