import { useEffect } from "react";
import { Brain, Quote, Send, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

const THINKING_LEVELS = ["off", "low", "medium", "high", "xhigh", "max"] as const;

export interface PendingSelection {
  text: string;
  chapterHref?: string;
}

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onAbort: () => void;
  isStreaming: boolean;
  bookReady: boolean;
  pendingSelection: PendingSelection | null;
  onClearSelection: () => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  thinkingLevel: string;
  onThinkingLevelChange: (level: string) => void;
  /** Optional left-most controls on the toolbar row (e.g. the model switcher). */
  leadingControls?: React.ReactNode;
  /** Optional custom placeholder (e.g. "Ask about this section…" in Guide mode). */
  placeholder?: string;
  /** Mobile shell: hides keyboard shortcut hints and adapts touch ergonomics. */
  mobile?: boolean;
  /** Compact single-row resting state (hides model/thinking bar until focused). */
  compactCollapsed?: boolean;
}

export function ChatInput({
  value,
  onChange,
  onSend,
  onAbort,
  isStreaming,
  bookReady,
  pendingSelection,
  onClearSelection,
  textareaRef,
  thinkingLevel,
  onThinkingLevelChange,
  leadingControls,
  placeholder,
  mobile = false,
  compactCollapsed = false,
}: ChatInputProps) {
  const { t } = useT();
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSend();
    }
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
    };
    resize();
    // Panel width is resizable; scrollHeight changes with wrapping, so
    // recompute on element resize too, not just on value changes.
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, textareaRef]);

  return (
    <div className="px-2 pb-2 pt-1">
      {pendingSelection && (
        <div className="mb-1.5 flex items-start gap-1.5 rounded-xl bg-muted px-3 py-1.5 text-xs text-muted-foreground">
          <Quote className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 flex-1">
            {t("chat.quoteSelection", {
              text: `${pendingSelection.text.slice(0, 60)}${pendingSelection.text.length > 60 ? "…" : ""}`,
            })}
          </span>
          <button
            onClick={onClearSelection}
            className="text-muted-foreground transition-colors hover:text-foreground"
            aria-label={t("chat.clearQuote")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <div className="group/input rounded-2xl border bg-popover shadow-soft transition-[box-shadow,border-color] duration-150 focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/20 motion-reduce:transition-none">
        <div className={cn("flex items-end", compactCollapsed && "gap-1 pr-1.5 py-0.5")}>
          <textarea
            ref={textareaRef}
            className={cn(
              "min-w-0 flex-1 resize-none border-0 bg-transparent px-3 py-2 text-sm",
              "placeholder:text-muted-foreground outline-none ring-0 focus:outline-none focus:ring-0",
            )}
            rows={1}
            placeholder={placeholder ?? t("chat.placeholder")}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isStreaming || !bookReady}
          />
          {compactCollapsed && (
            <div className="shrink-0 pb-1">
              {isStreaming ? (
                <Button size="icon-sm" onClick={onAbort} aria-label={t("chat.stop")}>
                  <Square />
                </Button>
              ) : (
                <Button
                  size="icon-sm"
                  onClick={onSend}
                  disabled={!value.trim() || isStreaming || !bookReady}
                  aria-label={t("chat.send")}
                >
                  <Send />
                </Button>
              )}
            </div>
          )}
        </div>
        {!compactCollapsed && (
          <div className="flex items-end justify-between gap-2 px-2 pb-1.5 pt-0.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2">
              {leadingControls}
              <Select value={thinkingLevel} onValueChange={onThinkingLevelChange} disabled={isStreaming}>
                <Tip label={t("chat.thinkingLevel")}>
                  <SelectTrigger className="h-6 w-auto gap-1 border-none bg-transparent px-1.5 text-2xs text-muted-foreground shadow-none focus:ring-0 dark:bg-transparent dark:hover:bg-transparent" aria-label={t("chat.thinkingLevel")}>
                    <Brain className={cn("size-3", thinkingLevel === "off" && "opacity-50")} />
                    <SelectValue />
                  </SelectTrigger>
                </Tip>
                <SelectContent position="popper" side="top" align="start">
                  {THINKING_LEVELS.map((level) => (
                    <SelectItem key={level} value={level}>{level}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* The key hint only matters on hardware keyboards while typing. */}
              {!mobile && (
                <span className="hidden truncate text-2xs text-muted-foreground group-focus-within/input:inline">
                  {t("chat.inputHint")}
                </span>
              )}
            </div>
            {isStreaming ? (
              <Button size="icon-sm" onClick={onAbort} aria-label={t("chat.stop")}>
                <Square />
              </Button>
            ) : (
              <Button
                size="icon-sm"
                onClick={onSend}
                disabled={!value.trim() || isStreaming || !bookReady}
                aria-label={t("chat.send")}
              >
                <Send />
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
