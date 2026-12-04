import { Fragment, useState } from "react";
import { Layers, MoreHorizontal, RotateCcw, Undo2 } from "lucide-react";
import { CompactionNotice } from "@/components/chat/CompactionNotice";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { MobileSheet } from "@/mobile/MobileSheet";
import { cn } from "@/lib/utils";
import { GuideChapterDigestCard } from "./GuideChapterDigestCard";
import { GuideIncompleteStepCard } from "./GuideIncompleteStepCard";
import { GuideSideThread } from "./GuideSideThread";
import { GuideStepSection, type GuideStepAction } from "./GuideStepSection";
import type { GuideBlockImage } from "@/agent/book/book-content";
import type {
  GuideChapterRun,
  GuideIncompleteStepNode,
  GuideSideQaNode,
  GuideStepNode,
  GuideTimelineMarker,
} from "@/lib/guide-document";
import type { RecordedGuideStep, StepRevisionOptions } from "@/types/agent";
import { useT } from "@/lib/i18n";

interface GuideChapterGroupProps {
  run: GuideChapterRun;
  isLatestRun: boolean;
  /** True when every block in `run.chapterIndex` is covered (allows generating a missing recap on demand). */
  chapterCompleted?: boolean;
  /** Number of subsequent chapter runs after `run` on the active spine (for rollback confirmation copy). */
  subsequentRunsCount?: number;
  markersByAfterStep: ReadonlyMap<number, GuideTimelineMarker[]>;
  incompleteStepsByAfterStep?: ReadonlyMap<number, GuideIncompleteStepNode[]>;
  activeTailIncompleteId?: string | null;
  expandedQuestionIndex?: number | null;
  bookReady: boolean;
  isStreaming: boolean;
  readOnly?: boolean;
  mobile?: boolean;
  canOpenStep: boolean;
  availableModels?: readonly string[];
  currentModel?: string | null;
  onOpenStep: (step: RecordedGuideStep) => Promise<boolean>;
  loadStepImages?: (step: RecordedGuideStep) => Promise<GuideBlockImage[]>;
  loadStepImageUrl?: (src: string) => Promise<string>;
  onRegenerateMessage: (messageIndex: number) => void;
  onRetryIncompleteWithModel?: (model: string, messageIndex: number) => void;
  onDismissIncompleteTail?: () => void;
  onReviseStep?: (targetAnchorId: string, options: StepRevisionOptions) => void;
  onSelectRevision?: (targetAnchorId: string, revisionId: string) => void;
  onUndoLatestStep?: () => void;
  onRereadChapter?: (run: GuideChapterRun) => void;
  onRollbackChapter?: (run: GuideChapterRun) => void;
  onRegenerateChapterMemory?: (chapterIndex: number, runAnchorId?: string | null, throughChapterIndex?: number) => void;
  onSwitchBranch: (anchorId: string, direction: -1 | 1) => void;
  editingQaId: string | null;
  editDraft: string;
  onDraftChange: (value: string) => void;
  onStartEditQa: (qa: GuideSideQaNode) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onRegenerateQa: (qa: GuideSideQaNode) => void;
  onSwitchQaBranch: (qa: GuideSideQaNode, anchorId: string, direction: -1 | 1) => void;
  registerItem?: (index: number, element: HTMLDivElement | null) => void;
  registerChapter?: (chapterIndex: number, element: HTMLElement | null) => void;
  extraActions?: (step: GuideStepNode) => readonly GuideStepAction[];
}

export function GuideTimelineDivider({ marker }: { marker: GuideTimelineMarker }) {
  const { t } = useT();
  if (marker.kind === "compaction") {
    return <CompactionNotice notice={marker.notice} />;
  }
  return (
    <div
      data-testid="guide-context-cut"
      className="flex items-center gap-2 py-1 text-xs text-muted-foreground"
    >
      <span className="h-px flex-1 bg-border" aria-hidden />
      <span className="flex items-center gap-1">
        <Layers className="h-3 w-3 shrink-0" aria-hidden />
        <span>{t("chat.guide.contextCutDivider")}</span>
      </span>
      <span className="h-px flex-1 bg-border" aria-hidden />
    </div>
  );
}

/**
 * Groups consecutive `GuideStepSection`s from the same chapter under one
 * chapter heading for companion-book reading flow.
 */
export function GuideChapterGroup({
  run,
  isLatestRun,
  chapterCompleted = false,
  subsequentRunsCount = 0,
  markersByAfterStep,
  incompleteStepsByAfterStep,
  activeTailIncompleteId = null,
  expandedQuestionIndex,
  bookReady,
  isStreaming,
  readOnly = false,
  mobile = false,
  canOpenStep,
  availableModels,
  currentModel,
  onOpenStep,
  loadStepImages,
  loadStepImageUrl,
  onRegenerateMessage,
  onRetryIncompleteWithModel,
  onDismissIncompleteTail,
  onReviseStep,
  onSelectRevision,
  onUndoLatestStep,
  onRereadChapter,
  onRollbackChapter,
  onRegenerateChapterMemory,
  onSwitchBranch,
  editingQaId,
  editDraft,
  onDraftChange,
  onStartEditQa,
  onSaveEdit,
  onCancelEdit,
  onRegenerateQa,
  onSwitchQaBranch,
  registerItem,
  registerChapter,
  extraActions,
}: GuideChapterGroupProps) {
  const { t } = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const [rollbackConfirmOpen, setRollbackConfirmOpen] = useState(false);
  const showChapterActions =
    !readOnly &&
    bookReady &&
    (Boolean(onRereadChapter) || (Boolean(onRollbackChapter) && Boolean(run.anchorEntryId)));

  const chapterActionsTrigger = (
    <button
      type="button"
      disabled={isStreaming}
      aria-label={t("guide.chapterActionsLabel")}
      data-testid="guide-chapter-actions-trigger"
      onClick={mobile ? () => setMenuOpen(true) : undefined}
      className={cn(
        "inline-flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
        mobile ? "h-8 w-8 active:bg-foreground/5" : "h-6 w-6",
      )}
    >
      <MoreHorizontal className="h-4 w-4" />
    </button>
  );

  const chapterActionsContent = (
    <div className={cn(mobile && "space-y-1 px-4 pt-1 pb-5")}>
      {onRereadChapter && (
        <button
          type="button"
          data-testid="guide-chapter-action-reread"
          onClick={() => {
            setMenuOpen(false);
            onRereadChapter(run);
          }}
          className={cn(
            "flex w-full items-start gap-2.5 text-left transition-colors hover:bg-foreground/5",
            mobile ? "min-h-12 rounded-xl px-3 py-2.5 active:bg-foreground/5" : "rounded-lg px-2 py-1.5",
          )}
        >
          <RotateCcw className={cn("mt-0.5 shrink-0 text-muted-foreground", mobile ? "h-4 w-4" : "h-3.5 w-3.5")} aria-hidden />
          <span className="min-w-0">
            <span className={cn("block font-medium text-foreground", mobile ? "text-sm" : "text-xs")}>
              {t("guide.chapterRereadAction")}
            </span>
            <span className={cn("block text-muted-foreground", mobile ? "mt-0.5 text-xs" : "text-2xs")}>
              {t("guide.chapterRereadHint")}
            </span>
          </span>
        </button>
      )}
      {onRollbackChapter && run.anchorEntryId && (
        <>
          {onRereadChapter && <div className="my-1 h-px bg-border/60" />}
          <button
            type="button"
            data-testid="guide-chapter-action-rollback"
            onClick={() => {
              setMenuOpen(false);
              setRollbackConfirmOpen(true);
            }}
            className={cn(
              "flex w-full items-center gap-2.5 text-left text-destructive transition-colors hover:bg-destructive/10",
              mobile ? "min-h-12 rounded-xl px-3 py-2.5 text-sm font-medium active:bg-destructive/10" : "rounded-lg px-2 py-1.5 text-xs",
            )}
          >
            <Undo2 className={cn("shrink-0", mobile ? "h-4 w-4" : "h-3.5 w-3.5")} aria-hidden />
            <span>{t("guide.chapterRollbackAction")}</span>
          </button>
        </>
      )}
    </div>
  );

  return (
    <section
      data-testid="guide-chapter-group"
      data-chapter-index={run.chapterIndex}
      ref={(el) => {
        if (!run.isReread) registerChapter?.(run.chapterIndex, el);
      }}
      className="space-y-5 scroll-mt-3"
    >
      <div className="flex items-center gap-2 pt-1">
        <h2 className="min-w-0 truncate text-sm font-semibold tracking-tight text-foreground">
          {run.chapterTitle}
        </h2>
        {run.isReread && (
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
            {t("guide.chapterReread")}
          </span>
        )}
        {showChapterActions && (
          <div className="ml-auto shrink-0">
            {mobile ? (
              <>
                {chapterActionsTrigger}
                <MobileSheet open={menuOpen} onOpenChange={setMenuOpen} title={run.chapterTitle}>
                  {chapterActionsContent}
                </MobileSheet>
              </>
            ) : (
              <Popover open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
                <Tip label={t("guide.chapterActionsLabel")}>
                  <PopoverTrigger asChild>{chapterActionsTrigger}</PopoverTrigger>
                </Tip>
                <PopoverContent align="end" sideOffset={6} className="w-60 p-1">
                  {chapterActionsContent}
                </PopoverContent>
              </Popover>
            )}

            <AlertDialog open={rollbackConfirmOpen} onOpenChange={setRollbackConfirmOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t("guide.chapterRollbackConfirmTitle", { title: run.chapterTitle })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {subsequentRunsCount > 0
                      ? t("guide.chapterRollbackConfirmDesc", { count: subsequentRunsCount })
                      : t("guide.chapterRollbackConfirmSingleDesc")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    data-testid="guide-chapter-rollback-confirm"
                    onClick={() => {
                      setRollbackConfirmOpen(false);
                      onRollbackChapter?.(run);
                    }}
                  >
                    {t("guide.chapterRollbackConfirmAction")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        )}
      </div>
      <div className="space-y-6">
        {run.steps.map((node) => {
          const trailingMarkers = markersByAfterStep.get(node.stepIndex) ?? [];
          const trailingIncomplete = incompleteStepsByAfterStep?.get(node.stepIndex) ?? [];
          const trailingItems = [
            ...trailingMarkers.map((marker) => ({
              kind: "marker" as const,
              sortKey: marker.messageIndex,
              marker,
            })),
            ...trailingIncomplete.map((attempt) => ({
              kind: "incomplete" as const,
              sortKey: attempt.requestMessageIndex,
              attempt,
            })),
          ].sort((a, b) => a.sortKey - b.sortKey);

          return (
            <Fragment key={node.id}>
              <GuideStepSection
                node={node}
                bookReady={bookReady}
                isStreaming={isStreaming}
                readOnly={readOnly}
                mobile={mobile}
                canOpenStep={canOpenStep}
                availableModels={availableModels}
                currentModel={currentModel}
                onOpenStep={onOpenStep}
                loadStepImages={loadStepImages}
                loadStepImageUrl={loadStepImageUrl}
                onRegenerateMessage={onRegenerateMessage}
                onReviseStep={onReviseStep}
                onSelectRevision={onSelectRevision}
                onUndoLatestStep={onUndoLatestStep}
                onSwitchBranch={onSwitchBranch}
                registerItem={registerItem}
                extraActions={extraActions}
              />
              {trailingItems.map((item) =>
                item.kind === "marker" ? (
                  <GuideTimelineDivider key={`marker-${item.marker.messageIndex}`} marker={item.marker} />
                ) : (
                  <GuideIncompleteStepCard
                    key={item.attempt.id}
                    node={item.attempt}
                    defaultExpanded={item.attempt.id === activeTailIncompleteId}
                    isTail={item.attempt.id === activeTailIncompleteId}
                    bookReady={bookReady}
                    isStreaming={isStreaming}
                    readOnly={readOnly}
                    mobile={mobile}
                    availableModels={availableModels}
                    currentModel={currentModel}
                    onRegenerate={onRegenerateMessage}
                    onRetryWithModel={onRetryIncompleteWithModel}
                    onDismiss={onDismissIncompleteTail}
                    registerItem={registerItem}
                  />
                ),
              )}
            </Fragment>
          );
        })}

        <GuideChapterDigestCard
          chapterIndex={run.chapterIndex}
          runAnchorId={run.anchorEntryId}
          record={run.digest}
          chapterCompleted={chapterCompleted}
          generating={run.digestGenerating}
          error={run.digestError}
          bookReady={bookReady}
          isStreaming={isStreaming}
          readOnly={readOnly}
          mobile={mobile}
          onRegenerate={onRegenerateChapterMemory}
        />

        <GuideSideThread
          threads={run.sideThreads}
          defaultExpanded={isLatestRun}
          expandedQuestionIndex={expandedQuestionIndex}
          isStreaming={isStreaming}
          bookReady={bookReady}
          readOnly={readOnly}
          mobile={mobile}
          editingQaId={editingQaId}
          editDraft={editDraft}
          onDraftChange={onDraftChange}
          onStartEdit={onStartEditQa}
          onSaveEdit={onSaveEdit}
          onCancelEdit={onCancelEdit}
          onRegenerate={onRegenerateQa}
          onSwitchBranch={onSwitchQaBranch}
          registerItem={registerItem}
        />
      </div>
    </section>
  );
}
