import type { GuideDocument } from "@/lib/guide-document";
import { stripBookImages } from "@/lib/book-images";

export interface GuideProseSegment {
  stepIndex: number;
  chapterIndex: number;
  chapterTitle: string;
  label: string;
  /** Markdown explanation with internal `cite:N` links cleaned into readable quotes. */
  markdown: string;
  /** Plain text suitable for continuous TTS playback or plain-text note saving. */
  plainText: string;
}

const CITE_LINK = /\[([^\]]+)\]\(cite:\d+\)/g;
const MD_IMAGE = /!\[([^\]]*)\]\([^)]+\)/g;
const MD_LINK = /\[([^\]]+)\]\([^)]+\)/g;
const MD_EMPHASIS = /[*_~`]+/g;
const MD_HEADING = /^\s*#{1,6}\s+/gm;
const MD_BULLET = /^\s*[-*+]\s+/gm;

/** Replace Litera's internal `[quote](cite:N)` and `book-image:` syntax with clean readable text. */
export function cleanGuideCitations(markdown: string): string {
  return stripBookImages(markdown.replace(CITE_LINK, "“$1”"));
}

/** Strip Markdown formatting into smooth readable prose (e.g. for Guided TTS or note excerpts). */
export function markdownToPlainProse(markdown: string): string {
  return cleanGuideCitations(markdown)
    .replace(MD_IMAGE, "")
    .replace(MD_LINK, "$1")
    .replace(MD_HEADING, "")
    .replace(MD_BULLET, "")
    .replace(MD_EMPHASIS, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Pure prose stream selector over `GuideDocument`: returns ordered chapter/step
 * prose segments with tool artifacts stripped and side questions separated.
 * Shared contract for Markdown export, Save-to-Note, and future Guided TTS.
 */
export function extractGuideProseSegments(document: GuideDocument): GuideProseSegment[] {
  return document.steps
    .filter((step) => step.explanation.trim().length > 0)
    .map((step) => {
      const markdown = cleanGuideCitations(step.explanation.trim());
      return {
        stepIndex: step.stepIndex,
        chapterIndex: step.chapterIndex,
        chapterTitle: step.chapterTitle,
        label: step.label,
        markdown,
        plainText: markdownToPlainProse(step.explanation),
      };
    });
}

export interface GuideExportOptions {
  bookTitle: string;
  includeSideQuestions?: boolean;
}

/** Format the entire `GuideDocument` into a clean, chapter-grouped Markdown companion document. */
export function formatGuideExportMarkdown(
  document: GuideDocument,
  { bookTitle, includeSideQuestions = true }: GuideExportOptions,
): string {
  const lines: string[] = [];
  const title = bookTitle.trim() || "Guided Reading Notes";
  lines.push(`# ${title}`);
  lines.push("");

  if (includeSideQuestions && document.orphanSideThreads.length > 0) {
    for (const qa of document.orphanSideThreads) {
      if (!qa.answer.trim()) continue;
      lines.push(`> **Q:** ${qa.question.trim()}`);
      lines.push(">");
      lines.push(`> ${cleanGuideCitations(qa.answer.trim()).replace(/\n/g, "\n> ")}`);
      lines.push("");
    }
  }

  for (const run of document.runs) {
    lines.push(`## ${run.chapterTitle}${run.isReread ? " (Re-read)" : ""}`);
    lines.push("");
    for (const step of run.steps) {
      lines.push(`### ${step.label}`);
      lines.push("");
      if (step.explanation.trim()) {
        lines.push(cleanGuideCitations(step.explanation.trim()));
        lines.push("");
      }
    }
    if (run.digest?.digest) {
      const digest = run.digest.digest;
      lines.push("### 本章复盘");
      lines.push("");
      if (digest.rawFallback) {
        lines.push(cleanGuideCitations(digest.rawFallback));
        lines.push("");
      } else {
        if (digest.thesis) {
          lines.push(digest.thesis);
          lines.push("");
        }
        for (const point of digest.points) {
          lines.push(`- ${point}`);
        }
        if (digest.points.length > 0) lines.push("");
        for (const anchor of digest.anchors) {
          lines.push(`- **${anchor.term}**：${anchor.note}`);
        }
        if (digest.anchors.length > 0) lines.push("");
        for (const quote of digest.quotes) {
          lines.push(`> ${cleanGuideCitations(quote)}`);
        }
        if (digest.quotes.length > 0) lines.push("");
      }
    }
    if (includeSideQuestions && run.sideThreads.length > 0) {
      for (const qa of run.sideThreads) {
        if (!qa.answer.trim()) continue;
        lines.push(`> **Q:** ${qa.question.trim()}`);
        lines.push(">");
        lines.push(`> ${cleanGuideCitations(qa.answer.trim()).replace(/\n/g, "\n> ")}`);
        lines.push("");
      }
    }
  }

  return `${lines.join("\n").trim()}\n`;
}

/** Build a safe single-component default filename for `save_text_file`. */
export function defaultGuideExportFileName(bookTitle: string): string {
  const sanitized = bookTitle
    .replace(/[/\\:*?"<>|\0]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return `${sanitized || "litera-guide"}-guide.md`;
}

/** Build a book highlight/note payload from a Guided step's explanation. */
export function buildGuideStepNote(step: { label: string; explanation: string }): {
  excerpt: string;
  note: string;
  color: "blue";
} {
  return {
    excerpt: step.label,
    note: markdownToPlainProse(step.explanation).slice(0, 3500),
    color: "blue",
  };
}

/**
 * Copy plain text to the clipboard with a textarea fallback for mobile WebViews
 * where `navigator.clipboard.writeText` may reject outside strict secure-context
 * user-gesture windows.
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback.
    }
  }
  if (typeof document === "undefined") {
    throw new Error("Clipboard unavailable");
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    const ok = document.execCommand("copy");
    if (!ok) throw new Error("Copy command failed");
  } finally {
    document.body.removeChild(textarea);
  }
}
