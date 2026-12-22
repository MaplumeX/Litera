import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  BookOpen,
  Compass,
  HelpCircle,
  Layers,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tip } from "@/components/ui/tooltip";
import { MobileSheet } from "@/mobile/MobileSheet";
import { normalizeFocusKey, splitOpenThreadPrefix } from "@/agent/runtime/guide-memory-format";
import { positionTitle } from "@/components/chat/GuideBar";
import type {
  GuideContextStats,
  GuideMemorySnapshot,
  GuideReaderFocusItem,
} from "@/types/agent";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface GuideMemoryPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memory: GuideMemorySnapshot | null;
  contextStats?: GuideContextStats | null;
  bookReady: boolean;
  isStreaming: boolean;
  /** Whether at least one chapter has finished (gates manual ledger refresh). */
  hasCompletedChapters?: boolean;
  readOnly?: boolean;
  mobile?: boolean;
  onJumpToChapter?: (chapterIndex: number) => void;
  onRefreshLedger?: () => void;
  onUpdateReaderFocus?: (update: {
    items?: GuideReaderFocusItem[];
    dismissedInferred?: string[];
  }) => void;
  onResetContext?: () => void;
}

function formatCompactTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  return `${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}k`;
}

/**
 * Interactive companion memory dialog for Guided reading:
 * surfaces the rolling Book memory ledger (arc, clickable chapter milestones,
 * evolving concepts/characters, open threads), lets the reader add/delete
 * pinned Reader Focus notes or pin/dismiss AI-inferred focus points, and
 * exposes the active context-window collapse control.
 */
export function GuideMemoryPanel({
  open,
  onOpenChange,
  memory,
  contextStats,
  bookReady,
  isStreaming,
  hasCompletedChapters = true,
  readOnly = false,
  mobile = false,
  onJumpToChapter,
  onRefreshLedger,
  onUpdateReaderFocus,
  onResetContext,
}: GuideMemoryPanelProps) {
  const { t } = useT();
  const [draft, setDraft] = useState("");

  const ledgerRecord = memory?.ledger ?? null;
  const ledger = ledgerRecord?.ledger ?? null;
  const pinnedFocus = memory?.pinnedFocus ?? [];
  const dismissedInferred = memory?.dismissedInferred ?? [];
  const dismissedSet = new Set(dismissedInferred.map(normalizeFocusKey));
  const pinnedSet = new Set(pinnedFocus.map((item) => normalizeFocusKey(item.text)));
  const activeInferred = (ledger?.inferredFocus ?? []).filter((item) => {
    const key = normalizeFocusKey(item);
    return key.length > 0 && !dismissedSet.has(key) && !pinnedSet.has(key);
  });

  const isGenerating =
    Boolean(memory?.ledgerGenerating) || (memory?.generatingChapters.length ?? 0) > 0;
  const canEditFocus = !readOnly && bookReady && Boolean(onUpdateReaderFocus);
  const canRefresh =
    !readOnly &&
    bookReady &&
    !isStreaming &&
    !isGenerating &&
    hasCompletedChapters &&
    Boolean(onRefreshLedger);

  const handleAddFocus = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !onUpdateReaderFocus || !canEditFocus) return;
    const nextItem: GuideReaderFocusItem = {
      id: crypto.randomUUID(),
      text,
      createdAt: new Date().toISOString(),
    };
    onUpdateReaderFocus({ items: [...pinnedFocus, nextItem] });
    setDraft("");
  };

  const handleDeleteFocus = (id: string) => {
    if (!onUpdateReaderFocus || !canEditFocus) return;
    onUpdateReaderFocus({ items: pinnedFocus.filter((item) => item.id !== id) });
  };

  const handlePinInferred = (text: string) => {
    if (!onUpdateReaderFocus || !canEditFocus) return;
    const nextItem: GuideReaderFocusItem = {
      id: crypto.randomUUID(),
      text: text.trim(),
      createdAt: new Date().toISOString(),
    };
    onUpdateReaderFocus({ items: [...pinnedFocus, nextItem] });
  };

  const handleDismissInferred = (text: string) => {
    if (!onUpdateReaderFocus || !canEditFocus) return;
    const key = normalizeFocusKey(text);
    if (dismissedSet.has(key)) return;
    onUpdateReaderFocus({ dismissedInferred: [...dismissedInferred, text.trim()] });
  };

  const refreshButton =
    onRefreshLedger && !readOnly ? (
      <Button
        type="button"
        size="xs"
        variant="outline"
        data-testid="guide-memory-refresh"
        disabled={!canRefresh}
        onClick={() => onRefreshLedger()}
        className={cn("shrink-0", mobile && "h-8 px-2.5 text-xs")}
      >
        {isGenerating ? (
          <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />
        ) : (
          <RefreshCw className="mr-1 h-3 w-3" aria-hidden />
        )}
        {isGenerating ? t("guide.memory.refreshing") : t("guide.memory.refresh")}
      </Button>
    ) : null;

  const syncedTitle = ledgerRecord
    ? positionTitle({
        chapterIndex: ledgerRecord.throughChapterIndex ?? ledgerRecord.chapterIndex,
        chapterTitle: ledgerRecord.throughChapterTitle ?? ledgerRecord.chapterTitle,
      })
    : "";
  const syncedBadge = ledgerRecord ? (
    <span
      className="max-w-44 shrink-0 truncate rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground"
      title={t("guide.memory.syncedThrough", { chapter: syncedTitle })}
    >
      {t("guide.memory.syncedThrough", { chapter: syncedTitle })}
    </span>
  ) : null;

  const bodyContent = (
    <div className={cn("flex-1 space-y-5 overflow-y-auto text-xs", mobile ? "px-4 py-3" : "px-5 py-4")}>
      {memory?.ledgerError && (
        <div
          data-testid="guide-memory-ledger-error"
          className="flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 break-words">{memory.ledgerError}</span>
        </div>
      )}
      {/* Reader Focus (always available, even before Chapter 1 finishes) */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-foreground">
          <Pin className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
          <h3 className="font-semibold">{t("guide.memory.readerFocus")}</h3>
        </div>

        <div className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3">
          <p className="text-2xs font-medium text-muted-foreground">
            {t("guide.memory.pinnedFocus")}
          </p>
          {pinnedFocus.length === 0 ? (
            <p className="text-2xs text-muted-foreground/80">
              {t("guide.memory.pinnedEmpty")}
            </p>
          ) : (
            <ul className="space-y-1.5" data-testid="guide-memory-pinned-list">
              {pinnedFocus.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1.5"
                >
                  <span className="min-w-0 flex-1 leading-relaxed text-foreground/90">
                    {item.text}
                  </span>
                  {canEditFocus && (
                    <Tip label={t("guide.memory.focusDelete")}>
                      <button
                        type="button"
                        aria-label={t("guide.memory.focusDelete")}
                        onClick={() => handleDeleteFocus(item.id)}
                        className={cn(
                          "mt-0.5 inline-flex shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive",
                          mobile ? "h-8 w-8" : "h-5 w-5",
                        )}
                      >
                        <Trash2 className={mobile ? "h-3.5 w-3.5" : "h-3 w-3"} aria-hidden />
                      </button>
                    </Tip>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canEditFocus && (
            <form onSubmit={handleAddFocus} className="flex items-center gap-1.5 pt-1">
              <Input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={t("guide.memory.focusPlaceholder")}
                data-testid="guide-memory-focus-input"
                className={cn("flex-1 bg-background", mobile ? "h-9 text-sm" : "h-7 text-xs")}
                maxLength={240}
              />
              <Button
                type="submit"
                size="xs"
                variant="secondary"
                data-testid="guide-memory-focus-add"
                disabled={!draft.trim()}
                className={cn("shrink-0", mobile ? "h-9 px-3 text-xs" : "h-7 px-2.5")}
              >
                <Plus className="mr-1 h-3 w-3" aria-hidden />
                {t("guide.memory.focusAdd")}
              </Button>
            </form>
          )}

          {activeInferred.length > 0 && (
            <div className="space-y-1.5 border-t border-border/60 pt-2.5">
              <p className="flex items-center gap-1 text-2xs font-medium text-muted-foreground">
                <Sparkles className="h-3 w-3 text-primary/70" aria-hidden />
                <span>{t("guide.memory.inferredFocus")}</span>
              </p>
              <ul className="space-y-1">
                {activeInferred.map((text) => (
                  <li
                    key={text}
                    className="flex items-start justify-between gap-2 rounded-lg bg-background/50 px-2.5 py-1.5 text-foreground/85"
                  >
                    <span className="min-w-0 flex-1 leading-relaxed">{text}</span>
                    {canEditFocus && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Tip label={t("guide.memory.pinInferred")}>
                          <button
                            type="button"
                            aria-label={t("guide.memory.pinInferred")}
                            onClick={() => handlePinInferred(text)}
                            className={cn(
                              "inline-flex items-center justify-center rounded text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary",
                              mobile ? "h-8 w-8" : "h-5 w-5",
                            )}
                          >
                            <Pin className={mobile ? "h-3.5 w-3.5" : "h-3 w-3"} aria-hidden />
                          </button>
                        </Tip>
                        <Tip label={t("guide.memory.dismissInferred")}>
                          <button
                            type="button"
                            aria-label={t("guide.memory.dismissInferred")}
                            onClick={() => handleDismissInferred(text)}
                            className={cn(
                              "inline-flex items-center justify-center rounded text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground",
                              mobile ? "h-8 w-8" : "h-5 w-5",
                            )}
                          >
                            <X className={mobile ? "h-3.5 w-3.5" : "h-3 w-3"} aria-hidden />
                          </button>
                        </Tip>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {!ledger ? (
        <div className="rounded-xl border border-dashed border-border/80 bg-muted/15 px-4 py-6 text-center text-muted-foreground">
          <BookOpen className="mx-auto mb-2 h-5 w-5 opacity-60" aria-hidden />
          <p className="leading-relaxed">{t("guide.memory.empty")}</p>
        </div>
      ) : (
        <>
          {/* Book Arc & Clickable Chapter Milestones */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-foreground">
              <Compass className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
              <h3 className="font-semibold">{t("guide.memory.arc")}</h3>
            </div>
            {ledger.arcSummary && (
              <p className="rounded-xl border border-border/60 bg-muted/20 p-3 leading-relaxed text-foreground/90">
                {ledger.arcSummary}
              </p>
            )}
            {ledger.milestones.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-2xs font-medium text-muted-foreground">
                  {t("guide.memory.milestones")}
                </p>
                <ul className="space-y-1" data-testid="guide-memory-milestones">
                  {ledger.milestones.map((item) => {
                    const title = positionTitle({
                      chapterIndex: item.chapterIndex,
                      chapterTitle: item.chapterTitle,
                    });
                    return (
                      <li key={`${item.chapterIndex}-${item.runAnchorId ?? ""}`}>
                        <button
                          type="button"
                          aria-label={t("guide.memory.jumpToChapter", { title })}
                          onClick={() => {
                            onOpenChange(false);
                            onJumpToChapter?.(item.chapterIndex);
                          }}
                          className={cn(
                            "flex w-full items-baseline gap-2 rounded-lg px-2 text-left transition-colors hover:bg-muted/60",
                            mobile ? "min-h-10 py-2" : "py-1.5",
                          )}
                        >
                          <span className="min-w-0 flex-1 leading-relaxed text-foreground/85">
                            <span className="mr-1.5 font-medium text-foreground">{title}</span>
                            <span className="text-muted-foreground">{item.summary}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>

          {/* Concepts & Characters Ledger */}
          {ledger.entities.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-foreground">
                <Tag className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
                <h3 className="font-semibold">{t("guide.memory.entities")}</h3>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2" data-testid="guide-memory-entities">
                {ledger.entities.map((entity, index) => (
                  <div
                    key={`${entity.name}-${index}`}
                    className="min-w-0 overflow-hidden rounded-lg border border-border/60 bg-muted/15 px-2.5 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="min-w-0 max-w-full break-words font-medium text-foreground">
                        {entity.name}
                      </span>
                      {entity.chapters && (
                        <span
                          className="min-w-0 max-w-full break-words rounded bg-muted px-1.5 py-0.5 text-2xs leading-snug text-muted-foreground"
                          title={entity.chapters}
                        >
                          {entity.chapters}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 break-words leading-relaxed text-muted-foreground">
                      {entity.note}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Open Threads & Foreshadowing */}
          {ledger.openThreads.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-foreground">
                <HelpCircle className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
                <h3 className="font-semibold">{t("guide.memory.openThreads")}</h3>
              </div>
              <ul className="space-y-1.5" data-testid="guide-memory-threads">
                {ledger.openThreads.map((thread, index) => {
                  const resolved = thread.chapter ? thread : splitOpenThreadPrefix(thread.text);
                  return (
                    <li
                      key={index}
                      className="min-w-0 break-words rounded-lg border border-border/60 bg-muted/15 px-2.5 py-1.5 leading-relaxed text-foreground/85"
                    >
                      {resolved.chapter && (
                        <span
                          className="mr-1.5 inline-block max-w-full break-words rounded bg-muted px-1.5 py-0.5 align-baseline text-2xs leading-snug text-muted-foreground"
                          title={resolved.chapter}
                        >
                          {resolved.chapter}
                        </span>
                      )}
                      <span>{resolved.text}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );

  const footerContent =
    contextStats && onResetContext && !readOnly ? (
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/20 py-3 text-xs",
          mobile ? "px-4" : "px-5",
        )}
      >
        <div className="space-y-0.5 text-muted-foreground">
          <p className="font-medium text-foreground">{t("guide.memory.contextSection")}</p>
          <p className="text-2xs tabular-nums">
            {t("chat.guide.contextWindow", {
              tokens: formatCompactTokens(contextStats.activeTokens),
              target: formatCompactTokens(contextStats.windowTarget),
            })}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          className={mobile ? "h-8 px-3 text-xs" : undefined}
          disabled={isStreaming || contextStats.activeTokens === 0}
          onClick={() => {
            onOpenChange(false);
            onResetContext();
          }}
        >
          {t("chat.guide.contextReset")}
        </Button>
      </div>
    ) : null;

  if (mobile) {
    return (
      <MobileSheet
        open={open}
        onOpenChange={onOpenChange}
        title={t("guide.memory.title")}
        hideTitle
        className="h-[84vh]"
      >
        <div data-testid="guide-memory-panel" className="flex h-full min-h-0 flex-col">
          <div className="shrink-0 space-y-2 border-b border-border/70 px-4 pt-2 pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Layers className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span className="truncate text-base font-semibold">{t("guide.memory.title")}</span>
              </div>
              {refreshButton}
            </div>
            {(syncedBadge || t("guide.memory.subtitle")) && (
              <div className="flex flex-wrap items-center gap-2">
                {syncedBadge}
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  {t("guide.memory.subtitle")}
                </p>
              </div>
            )}
          </div>
          {bodyContent}
          {footerContent}
        </div>
      </MobileSheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="guide-memory-panel"
        className="flex max-h-[82vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="border-b border-border/70 px-5 py-4 pr-11 text-left">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Layers className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <DialogTitle className="truncate text-sm font-semibold">
                {t("guide.memory.title")}
              </DialogTitle>
              {syncedBadge}
            </div>
            {refreshButton}
          </div>
          <DialogDescription className="text-2xs leading-relaxed text-muted-foreground">
            {t("guide.memory.subtitle")}
          </DialogDescription>
        </DialogHeader>

        {bodyContent}
        {footerContent}
      </DialogContent>
    </Dialog>
  );
}
