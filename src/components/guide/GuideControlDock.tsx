import { useState, type FocusEvent, type ReactNode, type RefObject } from "react";
import { ListEnd, SkipForward } from "lucide-react";
import { ChatInput, type PendingSelection } from "@/components/chat/ChatInput";
import { GuideBar } from "@/components/chat/GuideBar";
import { MobileSheet } from "@/mobile/MobileSheet";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { GuideContextStats, GuideStep, GuideStepPace } from "@/types/agent";

const PACES: readonly GuideStepPace[] = ["compact", "standard", "deep"];

function paceLabel(pace: GuideStepPace, t: ReturnType<typeof useT>["t"]): string {
  if (pace === "compact") return t("guide.paceCompact");
  if (pace === "deep") return t("guide.paceDeep");
  return t("guide.paceStandard");
}

function isInsideOverlay(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        '[data-radix-popper-content-wrapper], [role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"]',
      ),
    )
  );
}

interface GuideControlDockProps {
  nextStep: GuideStep | null | undefined;
  started: boolean;
  bookReady: boolean;
  isStreaming: boolean;
  readOnly?: boolean;
  mobile?: boolean;
  pace?: GuideStepPace;
  onPaceChange?: (pace: GuideStepPace) => void;
  onContinue: () => void;
  onSkip: () => void;
  onPick: () => void;
  contextStats?: GuideContextStats | null;
  onResetContext?: () => void;
  onOpenMemory?: () => void;
  input: string;
  onInputChange: (value: string) => void;
  onSend: () => void;
  onAbort: () => void;
  pendingSelection: PendingSelection | null;
  onClearSelection: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  thinkingLevel: string;
  onThinkingLevelChange: (level: string) => void;
  leadingControls?: ReactNode;
  /** Optional pace/style selector rendered beside the progression bar on desktop. */
  progressionExtras?: ReactNode;
}

/**
 * Bottom dock for `GuideWorkspace`: reading progression (`GuideBar`) takes
 * visual priority while the ask-about-section composer sits compactly below it.
 * On mobile, keeps the progression bar strictly single-row and folds the
 * composer's secondary toolbar until focused to maximize reading space.
 */
export function GuideControlDock({
  nextStep,
  started,
  bookReady,
  isStreaming,
  readOnly = false,
  mobile = false,
  pace = "standard",
  onPaceChange,
  onContinue,
  onSkip,
  onPick,
  contextStats,
  onResetContext,
  onOpenMemory,
  input,
  onInputChange,
  onSend,
  onAbort,
  pendingSelection,
  onClearSelection,
  textareaRef,
  thinkingLevel,
  onThinkingLevelChange,
  leadingControls,
  progressionExtras,
}: GuideControlDockProps) {
  const { t } = useT();
  const [composerFocused, setComposerFocused] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  if (readOnly) return null;

  const composerExpanded =
    !mobile || composerFocused || input.trim().length > 0 || pendingSelection !== null;
  const hideProgressionForTyping = mobile && composerFocused;

  const handleComposerBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!mobile) return;
    const next = event.relatedTarget;
    if (next && (event.currentTarget.contains(next) || isInsideOverlay(next))) return;
    setComposerFocused(false);
  };

  const handleSend = () => {
    if (mobile) setComposerFocused(false);
    onSend();
  };

  return (
    <div data-testid="guide-control-dock" className="border-t border-border/60 bg-background/90 pt-1.5">
      {bookReady && !hideProgressionForTyping && (
        mobile ? (
          <GuideBar
            nextStep={nextStep}
            started={started}
            disabled={isStreaming}
            mobile
            onContinue={onContinue}
            onSkip={onSkip}
            onPick={onPick}
            onOpenMore={nextStep ? () => setMoreOpen(true) : undefined}
            contextStats={contextStats}
            onResetContext={onResetContext}
            onOpenMemory={onOpenMemory}
          />
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-1.5 px-2.5 pt-0.5">
            <GuideBar
              nextStep={nextStep}
              started={started}
              disabled={isStreaming}
              onContinue={onContinue}
              onSkip={onSkip}
              onPick={onPick}
              contextStats={contextStats}
              onResetContext={onResetContext}
              onOpenMemory={onOpenMemory}
            />
            {progressionExtras}
          </div>
        )
      )}
      <div
        onFocusCapture={() => {
          if (mobile) setComposerFocused(true);
        }}
        onBlurCapture={handleComposerBlur}
      >
        <ChatInput
          value={input}
          onChange={onInputChange}
          onSend={handleSend}
          onAbort={onAbort}
          isStreaming={isStreaming}
          bookReady={bookReady}
          pendingSelection={pendingSelection}
          onClearSelection={onClearSelection}
          textareaRef={textareaRef}
          thinkingLevel={thinkingLevel}
          onThinkingLevelChange={onThinkingLevelChange}
          leadingControls={leadingControls}
          placeholder={t("guide.askPlaceholder")}
          mobile={mobile}
          compactCollapsed={mobile && !composerExpanded}
        />
      </div>

      {mobile && (
        <MobileSheet
          open={moreOpen}
          onOpenChange={setMoreOpen}
          title={t("guide.dockMore")}
        >
          <div className="space-y-4 px-5 pt-1 pb-5">
            {onPaceChange && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">{t("guide.paceLabel")}</p>
                <div className="grid grid-cols-3 gap-2">
                  {PACES.map((option) => {
                    const selected = option === pace;
                    return (
                      <button
                        key={option}
                        type="button"
                        disabled={isStreaming}
                        aria-pressed={selected}
                        data-testid={`guide-mobile-pace-${option}`}
                        onClick={() => onPaceChange(option)}
                        className={cn(
                          "min-h-11 rounded-xl border px-3 text-sm font-medium transition-colors active:scale-[0.98]",
                          selected
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "border-border/70 bg-background text-foreground/85 hover:bg-foreground/5",
                        )}
                      >
                        {paceLabel(option, t)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1 border-t border-border/60 pt-3">
              <button
                type="button"
                disabled={isStreaming}
                data-testid="guide-mobile-pick"
                onClick={() => {
                  setMoreOpen(false);
                  onPick();
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-foreground transition-colors active:bg-foreground/5 disabled:opacity-40"
              >
                <ListEnd className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>{t("chat.guide.pick")}</span>
              </button>
              <button
                type="button"
                disabled={isStreaming}
                data-testid="guide-mobile-skip"
                onClick={() => {
                  setMoreOpen(false);
                  onSkip();
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-foreground transition-colors active:bg-foreground/5 disabled:opacity-40"
              >
                <SkipForward className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>{t("chat.guide.skip")}</span>
              </button>
            </div>
          </div>
        </MobileSheet>
      )}
    </div>
  );
}
