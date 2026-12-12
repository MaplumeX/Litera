import { isValidElement, memo, useCallback, useMemo, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { AlertCircle, RefreshCw } from "lucide-react";
import type { AssistantBlock, AssistantChatMessage } from "@/types/agent";
import { ToolCallCard } from "./ToolCallCard";
import { AnswerProcess } from "./AnswerProcess";
import { Citation, CitationSettledContext } from "./Citation";
import { BookImage } from "./BookImage";
import { CopyButton, MESSAGE_ACTION_CLASS } from "./CopyButton";
import { TypingIndicator } from "./TypingIndicator";
import { useT } from "@/lib/i18n";
import { summarizeSources } from "@/lib/source-summary";
import { layoutAnswer, liveActivity } from "@/lib/answer-process";
import { isBookImageHref, resolveBookImageSrc, stripBookImages } from "@/lib/book-images";
import { citationChapterIndex, isCitationHref, stripCitations } from "@/lib/citations";

function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return "";
}

const markdownComponents: Components = {
  a: ({ href, children }) =>
    isCitationHref(href) ? (
      <Citation chapterIndex={citationChapterIndex(href)} quote={nodeText(children)}>
        {children}
      </Citation>
    ) : (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ),
  img: ({ src, alt, title }) => {
    const bookSrc = resolveBookImageSrc(src);
    if (bookSrc) return <BookImage src={bookSrc} alt={alt} title={title} />;
    return <img src={src} alt={alt ?? ""} title={title} />;
  },
};

// Keep `cite:` links for Citations and `book-image:` targets for inline Book figures;
// everything else gets the default sanitizing.
const urlTransform = (url: string) =>
  isCitationHref(url) || isBookImageHref(url) ? url : defaultUrlTransform(url);

/**
 * LaTeX 定界符预处理：
 * 1. `\[...\]` / `\(...\)` → remark-math 认识的 `$$...$$` / `$...$`；
 * 2. 单行 `$$...$$` → 独立成段的 flow 形式（remark-math 要求 `$$` 后换行
 *    才解析为块级 math，单行形式会被当作行内公式）。
 * 只处理围栏代码块与行内代码之外的内容；奇数下标是 split 捕获组命中的
 * 代码片段，原样保留。
 */
export function normalizeLatexDelimiters(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((segment, index) =>
      index % 2 === 1
        ? segment
        : segment
            .replace(/\\\[([\s\S]*?)\\\]/g, "\n\n$$$$\n$1\n$$$$\n\n")
            .replace(/\\\(([\s\S]*?)\\\)/g, "$$$1$$")
            .replace(/\$\$([^\n$]+)\$\$/g, "\n\n$$$$\n$1\n$$$$\n\n"),
    )
    .join("");
}

/** The expensive part (remark/rehype + KaTeX) isolated so it only re-runs
 * when the text itself changes — never when sibling props (like the
 * regenerate button attachment) flip. */
const MarkdownBody = memo(function MarkdownBody({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={markdownComponents}
      urlTransform={urlTransform}
    >
      {text}
    </ReactMarkdown>
  );
});

/** Settled assistant-style Markdown (math, Citations) outside a message bubble. */
export function MarkdownText({ text }: { text: string }) {
  const normalized = useMemo(() => normalizeLatexDelimiters(text), [text]);
  return (
    <div className="prose prose-sm max-w-none overflow-x-auto dark:prose-invert">
      <CitationSettledContext.Provider value={true}>
        <MarkdownBody text={normalized} />
      </CitationSettledContext.Provider>
    </div>
  );
}

const TextBlock = memo(function TextBlock({
  text,
  streaming,
  onRegenerate,
  branchSwitcher,
}: {
  text: string;
  streaming: boolean;
  onRegenerate?: () => void;
  branchSwitcher?: ReactNode;
}) {
  const { t } = useT();
  // Memoized: every keystroke in the chat input re-renders the whole panel,
  // and re-running this regex pipeline plus the markdown/KaTeX parse per
  // keystroke is what froze long sessions.
  const normalized = useMemo(() => normalizeLatexDelimiters(text), [text]);
  return (
    <div>
      <div className="prose prose-sm max-w-none overflow-x-auto dark:prose-invert">
        <CitationSettledContext.Provider value={!streaming}>
          <MarkdownBody text={normalized} />
        </CitationSettledContext.Provider>
        {streaming && (
          <span className="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
        )}
      </div>
      <div className="mt-1 -ml-1 flex h-6 items-center gap-0.5">
        {branchSwitcher}
        <div className="message-actions flex items-center gap-0.5">
          <CopyButton text={stripBookImages(stripCitations(text))} />
          {onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              className={MESSAGE_ACTION_CLASS}
              aria-label={t("chat.regenerate")}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

function messageBlocks(message: AssistantChatMessage): AssistantBlock[] {
  if (message.blocks) return message.blocks;
  return message.content ? [{ type: "text", text: message.content }] : [];
}

interface AssistantMessageProps {
  message: AssistantChatMessage;
  /** Visible message index in the transcript, forwarded to `onRegenerate`. */
  messageIndex?: number;
  streaming?: boolean;
  /** Whether the caller allows regeneration at all (e.g. not while streaming). */
  canRegenerate?: boolean;
  /** Stable callback: inline arrows would defeat memoization of the whole list. */
  onRegenerate?: (messageIndex?: number) => void;
  /** Optional assistant-level branch switcher for regenerated replies. */
  branchSwitcher?: ReactNode;
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  messageIndex,
  streaming = false,
  canRegenerate = true,
  onRegenerate,
  branchSwitcher,
}: AssistantMessageProps) {
  const { t } = useT();
  const handleRegenerate = useCallback(
    () => onRegenerate?.(messageIndex),
    [messageIndex, onRegenerate],
  );
  const blocks = messageBlocks(message);
  const { process, answer } = useMemo(() => layoutAnswer(blocks), [blocks]);
  const sources = useMemo(() => summarizeSources(blocks), [blocks]);
  const activity = liveActivity(blocks, streaming);
  const lastBlock = blocks[blocks.length - 1];
  const liveThinking = activity?.kind === "thinking" && lastBlock?.type === "thinking" ? lastBlock.text : undefined;
  const lastTextIndex = answer.reduce((last, entry) => (entry.block.type === "text" ? entry.index : last), -1);
  const isError = !streaming && message.stopReason === "error";
  return (
    <div className="message-row min-w-0">
      <div className="min-w-0 space-y-2">
        {streaming && blocks.length === 0 && <TypingIndicator />}
        {(process.length > 0 || activity) && (
          <AnswerProcess steps={process} sources={sources} activity={activity} liveThinking={liveThinking} />
        )}
        {answer.map(({ index, block }) =>
          block.type === "toolCall" ? (
            <ToolCallCard key={block.toolCall.toolCallId} call={block.toolCall} />
          ) : block.type === "text" ? (
            <TextBlock
              key={index}
              text={block.text}
              streaming={streaming && index === lastTextIndex}
              onRegenerate={
                canRegenerate && !streaming && !isError && index === lastTextIndex && onRegenerate
                  ? handleRegenerate
                  : undefined
              }
              branchSwitcher={index === lastTextIndex ? branchSwitcher : undefined}
            />
          ) : null,
        )}
        {!streaming && lastTextIndex === -1 && !isError && ((canRegenerate && onRegenerate) || branchSwitcher) && (
          <div className="-ml-1 flex h-6 items-center gap-0.5">
            {branchSwitcher}
            {canRegenerate && onRegenerate && (
              <div className="message-actions flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={handleRegenerate}
                  className={MESSAGE_ACTION_CLASS}
                  aria-label={t("chat.regenerate")}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
        {!streaming && message.stopReason === "aborted" && (
          <div className="flex h-6 items-center">
            <span className="text-2xs text-muted-foreground/70">{t("chat.stopped")}</span>
          </div>
        )}
        {!streaming && message.stopReason === "length" && (
          <div
            role="status"
            className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0 opacity-75" />
            <span className="min-w-0 break-words">{t("chat.truncated")}</span>
          </div>
        )}
        {isError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-2.5 py-2 text-xs text-destructive"
          >
            <div className="flex min-w-0 items-start gap-1.5">
              <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {message.errorMessage ?? t("chat.requestFailed")}
              </span>
            </div>
            {canRegenerate && onRegenerate && (
              <button
                type="button"
                onClick={handleRegenerate}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/15"
                aria-label={t("chat.retry")}
              >
                <RefreshCw className="h-3 w-3" />
                <span>{t("chat.retry")}</span>
              </button>
            )}
          </div>
        )}
        {isError && lastTextIndex === -1 && branchSwitcher && (
          <div className="-ml-1 flex h-6 items-center gap-0.5">{branchSwitcher}</div>
        )}
      </div>
    </div>
  );
});
