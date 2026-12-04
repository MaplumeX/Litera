import { useState } from "react";
import { AlertCircle, BookmarkCheck, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { AssistantMessage } from "@/components/chat/AssistantMessage";
import { Button } from "@/components/ui/button";
import { positionTitle } from "@/components/chat/GuideBar";
import type { GuideChapterDigestRecord } from "@/types/agent";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface GuideChapterDigestCardProps {
  chapterIndex: number;
  runAnchorId: string | null;
  record?: GuideChapterDigestRecord | null;
  chapterCompleted?: boolean;
  generating?: boolean;
  error?: string;
  bookReady: boolean;
  isStreaming: boolean;
  readOnly?: boolean;
  mobile?: boolean;
  onRegenerate?: (chapterIndex: number, runAnchorId?: string | null, throughChapterIndex?: number) => void;
}

/**
 * Quiet collapsible Chapter recap card anchored at the end of a `GuideChapterGroup`.
 * Collapsed by default with a single-line thesis preview; expands to show core
 * takeaways, retrieval anchors, verified Book citations, and a Regenerate action.
 */
export function GuideChapterDigestCard({
  chapterIndex,
  runAnchorId,
  record,
  chapterCompleted = false,
  generating = false,
  error,
  bookReady,
  isStreaming,
  readOnly = false,
  mobile = false,
  onRegenerate,
}: GuideChapterDigestCardProps) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);

  const digest = record?.digest;
  const canRegenerate = Boolean(onRegenerate) && !readOnly && bookReady && !isStreaming && !generating;
  const triggerRegenerate = () => {
    if (record?.throughChapterIndex !== undefined) {
      onRegenerate?.(record.chapterIndex, runAnchorId, record.throughChapterIndex);
    } else {
      onRegenerate?.(record?.chapterIndex ?? chapterIndex, runAnchorId);
    }
  };

  if (!record && !generating && !error) {
    if (!chapterCompleted || !canRegenerate) return null;
    return (
      <div
        data-testid="guide-chapter-digest"
        className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-dashed border-border/70 bg-muted/15 px-3 py-2"
      >
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
          <span className="truncate">{t("guide.digest.title")}</span>
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          data-testid="guide-digest-generate"
          className={cn(
            "shrink-0 px-2 text-2xs text-muted-foreground hover:text-foreground",
            mobile ? "h-8 text-xs" : "h-6",
          )}
          onClick={triggerRegenerate}
        >
          <RefreshCw className="mr-1 h-3 w-3" aria-hidden />
          {t("guide.digest.generate")}
        </Button>
      </div>
    );
  }
  const isRange =
    record?.throughChapterIndex !== undefined && record.throughChapterIndex > record.chapterIndex;
  const rangeNote =
    isRange && record
      ? t("guide.digest.rangeNote", {
          from: positionTitle({ chapterIndex: record.chapterIndex, chapterTitle: record.chapterTitle }),
          to: positionTitle({
            chapterIndex: record.throughChapterIndex!,
            chapterTitle: record.throughChapterTitle,
          }),
        })
      : null;

  const quotesMarkdown =
    digest && digest.quotes.length > 0
      ? digest.quotes.map((quote) => `> ${quote}`).join("\n\n")
      : "";

  return (
    <div
      data-testid="guide-chapter-digest"
      className="mt-3 rounded-xl border border-border/70 bg-muted/20 px-3 py-2"
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? t("guide.digest.collapse") : t("guide.digest.expand")}
          onClick={() => setExpanded((value) => !value)}
          disabled={!digest && !error}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:hover:text-muted-foreground",
            mobile && "min-h-10 py-1",
          )}
        >
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
              expanded && "rotate-90",
              !digest && !error && "opacity-40",
            )}
            aria-hidden
          />
          {generating ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden />
          ) : error && !digest ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden />
          ) : (
            <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
          )}
          <span className="shrink-0 font-medium text-foreground/90">
            {generating
              ? t("guide.digest.generating")
              : error && !digest
                ? t("guide.digest.failed")
                : t("guide.digest.title")}
          </span>
          {!expanded && digest?.thesis && !generating && (
            <span className="min-w-0 truncate text-muted-foreground/90">
              · {digest.thesis}
            </span>
          )}
        </button>

        {error && !digest && canRegenerate && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="h-6 shrink-0 px-2 text-2xs"
            onClick={triggerRegenerate}
          >
            <RefreshCw className="mr-1 h-3 w-3" aria-hidden />
            {t("guide.digest.retry")}
          </Button>
        )}
      </div>

      {expanded && (
        <div className="mt-2.5 space-y-3 border-t border-border/60 pt-2.5 text-xs">
          {error && (
            <div className="flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 break-words">{error}</span>
            </div>
          )}

          {digest && digest.rawFallback ? (
            <div className="space-y-2">
              {digest.legacy && (
                <p className="text-2xs font-medium text-muted-foreground">
                  {t("guide.digest.legacyHint")}
                </p>
              )}
              <div className="text-foreground/90">
                <AssistantMessage
                  message={{ role: "assistant", content: digest.rawFallback }}
                  streaming={false}
                  canRegenerate={false}
                />
              </div>
            </div>
          ) : digest ? (
            <div className="space-y-3">
              {digest.thesis && (
                <p className="leading-relaxed text-foreground/95 font-medium">
                  {digest.thesis}
                </p>
              )}

              {digest.points.length > 0 && (
                <div className="space-y-1">
                  <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("guide.digest.points")}
                  </p>
                  <ul className="space-y-1 pl-4 text-foreground/85 list-disc">
                    {digest.points.map((point, index) => (
                      <li key={index} className="leading-relaxed">
                        {point}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {digest.anchors.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("guide.digest.anchors")}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {digest.anchors.map((anchor, index) => (
                      <div
                        key={`${anchor.term}-${index}`}
                        className="rounded-lg border border-border/60 bg-background/70 px-2 py-1 leading-snug"
                      >
                        <span className="font-medium text-foreground">{anchor.term}</span>
                        <span className="text-muted-foreground">：{anchor.note}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {quotesMarkdown && (
                <div className="space-y-1">
                  <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("guide.digest.quotes")}
                  </p>
                  <AssistantMessage
                    message={{ role: "assistant", content: quotesMarkdown }}
                    streaming={false}
                    canRegenerate={false}
                  />
                </div>
              )}
            </div>
          ) : null}

          {(rangeNote || canRegenerate) && (
            <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2 text-2xs text-muted-foreground">
              <span className="truncate">{rangeNote ?? ""}</span>
              {canRegenerate && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="guide-digest-regenerate"
                  className="h-6 shrink-0 px-2 text-2xs text-muted-foreground hover:text-foreground"
                  onClick={triggerRegenerate}
                >
                  <RefreshCw className="mr-1 h-3 w-3" aria-hidden />
                  {digest?.legacy ? t("guide.digest.upgrade") : t("guide.digest.regenerate")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
