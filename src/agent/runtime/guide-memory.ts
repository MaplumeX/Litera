import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  clampThinkingLevel,
  normalizeContext,
  type Api,
  type Model,
  type ModelThinkingLevel,
  type ThinkingLevel,
} from "@earendil-works/pi-ai";
import { normalizeFocusKey } from "./guide-memory-format";
import type { RecapChapters } from "./guide";
import type {
  GuideBookLedger,
  GuideChapterDigest,
  GuideDigestAnchor,
  GuideLedgerEntity,
  GuideLedgerMilestone,
  GuideLedgerThread,
  GuideReaderFocusItem,
} from "@/types/agent";

const RETELLING_MAX_CHARS = 55_000;
const SIDE_QA_MAX_CHARS = 6_000;
const LEDGER_CHAPTERS_MAX_CHARS = 55_000;
const MEMORY_MAX_TOKENS = 2_800;
const MEMORY_REASONING_MAX_TOKENS = 8_000;
const MEMORY_HIGH_REASONING_MAX_TOKENS = 16_000;
const DIGEST_ONLY_MAX_TOKENS = 2_000;
const DIGEST_ONLY_REASONING_MAX_TOKENS = 5_000;
const DIGEST_ONLY_HIGH_REASONING_MAX_TOKENS = 10_000;
const LEDGER_ONLY_MAX_TOKENS = 2_400;
const LEDGER_ONLY_REASONING_MAX_TOKENS = 6_000;
const LEDGER_ONLY_HIGH_REASONING_MAX_TOKENS = 12_000;

function resolveMemoryStreamParams(
  model: Model<Api>,
  thinkingLevel: ModelThinkingLevel | undefined,
  limits: { base: number; reasoning: number; highReasoning: number },
): { maxTokens: number; reasoning?: ThinkingLevel } {
  const clamped = thinkingLevel ? clampThinkingLevel(model, thinkingLevel) : "off";
  const reasoning: ThinkingLevel | undefined = clamped === "off" ? undefined : clamped;
  const isHighReasoning = reasoning === "high" || reasoning === "xhigh" || reasoning === "max";
  const needsReasoningHeadroom =
    Boolean(reasoning) || model.reasoning || model.provider.startsWith("custom-");
  const targetMax = isHighReasoning
    ? limits.highReasoning
    : needsReasoningHeadroom
      ? limits.reasoning
      : limits.base;
  const maxTokens = model.maxTokens > 0 ? Math.min(targetMax, model.maxTokens) : targetMax;
  return { maxTokens, ...(reasoning ? { reasoning } : {}) };
}

/** Chapters below BOTH thresholds skip standalone LLM summarization so short front matter/interludes don't waste calls. */
export const TRIVIAL_CHAPTER_MAX_CHARS = 600;
export const TRIVIAL_RETELLING_MAX_CHARS = 500;

const MAX_POINTS = 6;
const MAX_ANCHORS = 8;
const MAX_QUOTES = 2;
const MAX_ENTITIES = 25;
const MAX_OPEN_THREADS = 8;
const MAX_INFERRED_FOCUS = 5;

const MEMORY_SYSTEM_PROMPT =
  "You maintain companion reading memory for a guided book-reading assistant. Output only the requested XML-tagged Markdown sections with no extra preamble or commentary.";

export interface CompactTocItem {
  index: number;
  label: string;
  depth?: number;
  chars?: number;
}

export interface ChapterSideQa {
  question: string;
  answer: string;
}

export interface ChapterMemoryBundleInput extends RecapChapters {
  bookTitle: string;
  bookAuthor?: string;
  toc?: readonly CompactTocItem[];
  /** Active-revision guided step explanations for the chapter(s), in order. */
  retelling: readonly string[];
  /** Reader follow-up Q&As from this chapter's side-thread, if any. */
  sideQa?: readonly ChapterSideQa[];
  /** Rolling Book memory ledger from before this chapter, if any. */
  previousLedger?: GuideBookLedger | null;
  /** User-pinned Reader Focus notes (read-only context, never overwritten by AI). */
  pinnedFocus?: readonly GuideReaderFocusItem[];
  /** AI-inferred focus items the reader explicitly dismissed. */
  dismissedInferred?: readonly string[];
  /** Chapter run anchor ID for deterministic milestone linking. */
  runAnchorId?: string | null;
  /** Refresh only `<chapter_digest>` without rewriting the whole-book `<book_ledger>`. */
  digestOnly?: boolean;
}

export interface GeneratedChapterMemoryBundle {
  digest: GuideChapterDigest;
  ledger?: GuideBookLedger;
}

/** Whether a finished chapter (or multi-chapter range) is too brief to justify a standalone LLM memory call. */
export function isTrivialChapterForMemory(chapterChars: number, retelling: readonly string[]): boolean {
  const retellingChars = retelling.reduce((sum, part) => sum + part.trim().length, 0);
  return chapterChars > 0 && chapterChars < TRIVIAL_CHAPTER_MAX_CHARS && retellingChars < TRIVIAL_RETELLING_MAX_CHARS;
}

function chapterLabel(chapterIndex: number, chapterTitle?: string): string {
  return chapterTitle ? `chapterIndex ${chapterIndex} ("${chapterTitle}")` : `chapterIndex ${chapterIndex}`;
}

function rangeLabel(chapters: RecapChapters): string {
  const first = chapterLabel(chapters.chapterIndex, chapters.chapterTitle);
  return chapters.throughChapterIndex === undefined
    ? first
    : `${first} through ${chapterLabel(chapters.throughChapterIndex, chapters.throughChapterTitle)}`;
}

/** Compact TOC outline centered around the finished chapter(s) so the model knows its place in the book. */
export function formatCompactTocForMemory(
  toc: readonly CompactTocItem[] | undefined,
  chapters: RecapChapters,
): string {
  if (!toc || toc.length === 0) return "";
  const nonEmpty = toc.filter((entry) => (entry.chars ?? 1) > 0);
  if (nonEmpty.length === 0) return "";
  const start = chapters.chapterIndex;
  const end = chapters.throughChapterIndex ?? start;

  let selected = nonEmpty;
  if (nonEmpty.length > 60) {
    const targetPos = nonEmpty.findIndex((entry) => entry.index >= start);
    const center = targetPos >= 0 ? targetPos : 0;
    const head = nonEmpty.slice(0, 5);
    const middle = nonEmpty.slice(Math.max(5, center - 15), Math.min(nonEmpty.length - 5, center + 16));
    const tail = nonEmpty.slice(Math.max(nonEmpty.length - 5, 5));
    const seen = new Set<number>();
    selected = [...head, ...middle, ...tail].filter((entry) => {
      if (seen.has(entry.index)) return false;
      seen.add(entry.index);
      return true;
    });
  }

  return selected
    .map((entry) => {
      const indent = "  ".repeat(Math.min(2, Math.max(0, entry.depth ?? 0)));
      const mark = entry.index >= start && entry.index <= end ? "  <-- JUST FINISHED" : "";
      return `${indent}- [Ch.${entry.index + 1} | chapterIndex ${entry.index}] ${entry.label.trim() || `Chapter ${entry.index + 1}`}${mark}`;
    })
    .join("\n");
}

/** Chunk-safe retelling condenser: preserves opening, step transitions, and ending even for very long chapters. */
export function prepareRetellingForMemory(retelling: readonly string[], maxChars = RETELLING_MAX_CHARS): string {
  const cleaned = retelling.map((part) => part.trim()).filter(Boolean);
  if (cleaned.length === 0) return "";
  const joined = cleaned.join("\n\n---\n\n");
  if (joined.length <= maxChars) return joined;

  const separator = "\n\n---\n\n";
  const marker = "\n\n[...middle omitted...]\n\n";
  const separatorBudget = (cleaned.length - 1) * separator.length;
  const perStep = Math.max(800, Math.floor((maxChars - separatorBudget) / cleaned.length));
  return cleaned
    .map((part) => {
      if (part.length <= perStep) return part;
      const available = Math.max(400, perStep - marker.length);
      const headLen = Math.floor(available * 0.6);
      const tailLen = available - headLen;
      return `${part.slice(0, headLen).trimEnd()}${marker}${part.slice(-tailLen).trimStart()}`;
    })
    .join(separator);
}

/** Condense chapter side-thread Q&As, prioritizing reader questions verbatim. */
export function formatSideQaForMemory(sideQa: readonly ChapterSideQa[] | undefined, maxChars = SIDE_QA_MAX_CHARS): string {
  if (!sideQa || sideQa.length === 0) return "";
  const lines: string[] = [];
  let used = 0;
  for (const qa of sideQa) {
    const q = qa.question.trim();
    if (!q) continue;
    const a = qa.answer.trim();
    const answerExcerpt = a.length > 420 ? `${a.slice(0, 420).trimEnd()}…` : a;
    const block = answerExcerpt ? `Q: ${q}\nA (excerpt): ${answerExcerpt}` : `Q: ${q}`;
    if (used + block.length + 2 > maxChars) break;
    lines.push(block);
    used += block.length + 2;
  }
  return lines.join("\n\n");
}

function formatPreviousLedgerInput(ledger: GuideBookLedger | null | undefined): string {
  if (!ledger) return "";
  const parts: string[] = [];
  if (ledger.arcSummary) parts.push(`Arc so far:\n${ledger.arcSummary}`);
  if (ledger.milestones.length > 0) {
    parts.push(
      `Existing chapter milestones (preserved automatically by code — do NOT repeat them):\n${ledger.milestones
        .map((m) => `- [Ch.${m.chapterIndex + 1}${m.chapterTitle ? ` ${m.chapterTitle}` : ""}] ${m.summary}`)
        .join("\n")}`,
    );
  }
  if (ledger.entities.length > 0) {
    parts.push(
      `Current concepts/characters ledger:\n${ledger.entities
        .map((e) => `- **${e.name}**${e.chapters ? ` (${e.chapters})` : ""}: ${e.note}`)
        .join("\n")}`,
    );
  }
  if (ledger.openThreads.length > 0) {
    parts.push(
      `Current open threads:\n${ledger.openThreads
        .map((t) => `- ${t.chapter ? `[${t.chapter}] ` : ""}${t.text}`)
        .join("\n")}`,
    );
  }
  if (ledger.inferredFocus.length > 0) {
    parts.push(`Current AI-inferred reader focus:\n${ledger.inferredFocus.map((f) => `- ${f}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

function buildMemoryPrompt(input: ChapterMemoryBundleInput): string {
  const citeRule = input.throughChapterIndex === undefined
    ? `Use cite:${input.chapterIndex} for verbatim quotes from this chapter.`
    : `Use the exact chapterIndex each quote came from (as in the retelling's own [quote](cite:N) links).`;

  const digestInstructions = `Write <chapter_digest> for the finished chapter(s):
- Write in the same language as <retelling>.
- Adapt naturally to the book's genre — do NOT force an academic template onto fiction or technical books:
  * Non-fiction / philosophy / social science: thesis, argument progression, definitions/concepts, debates/interlocutors.
  * Fiction / narrative / drama: key plot turns, character state & relationship shifts, motifs, foreshadowing.
  * History / biography: timeline turning points, actors/factions, causal chains.
  * Technical / textbook: core models/abstractions/formulas, prerequisites, key examples/counterexamples.
- <thesis>: 1 sharp sentence stating what this chapter accomplishes and how it advances the book (using <toc> and <previous_ledger> when available).
- <milestone>: 1 compact sentence (<= 45 words / 80 CJK chars) for the whole-book timeline index.
- <points>: 3 to ${MAX_POINTS} substantive, ordered bullet points (\`- ...\`). Skip fluff and meta-commentary.
- <anchors>: 2 to ${MAX_ANCHORS} high-signal retrieval anchors (\`- **Term**: concise explanation\`) naming key concepts, characters, terms, places, or mechanisms so the reader can review and the assistant can search later.
- <quotes>: 0 to ${MAX_QUOTES} truly pivotal verbatim sentences as \`- [exact quote](cite:CHAPTER_INDEX)\` links, copied from <retelling>. Leave empty if none is genuinely essential. ${citeRule}`;

  if (input.digestOnly) {
    return `${digestInstructions}

Output ONLY this XML structure:
<chapter_digest>
<thesis>...</thesis>
<milestone>...</milestone>
<points>
- ...
</points>
<anchors>
- **Term**: ...
</anchors>
<quotes>
- [exact quote](cite:${input.chapterIndex})
</quotes>
</chapter_digest>`;
  }

  return `${digestInstructions}

Then write <book_ledger> updating the compact whole-book long-term memory (merging <previous_ledger> with this chapter):
- <arc_summary>: 2 to 3 concise sentences synthesizing the book's overarching trajectory up through this chapter.
- <entities>: Up to ${MAX_ENTITIES} most important concepts, characters, or mechanisms across the book so far (\`- **Name** (Ch.X→Ch.Y): current evolved definition/status\`). UPDATE existing entries in place when refined or transformed; merge duplicates; drop minor one-off mentions.
- <open_threads>: Up to ${MAX_OPEN_THREADS} unresolved questions, promised later arguments, or narrative foreshadowing (\`- [Ch.X] ...\`). REMOVE threads that this chapter resolved. Leave empty if none.
- <inferred_focus>: Up to ${MAX_INFERRED_FOCUS} concise bullets capturing themes, questions, or confusions the reader actively probed in <reader_questions> (preserving still-relevant items from <previous_ledger>). Do NOT repeat items already in <pinned_reader_focus> or <dismissed_focus>. Leave empty if none.
- Do NOT output a chapter milestone list inside <book_ledger>; code merges <milestone> deterministically.

Output ONLY this exact XML structure:
<chapter_digest>
<thesis>...</thesis>
<milestone>...</milestone>
<points>
- ...
</points>
<anchors>
- **Term**: ...
</anchors>
<quotes>
- [exact quote](cite:${input.chapterIndex})
</quotes>
</chapter_digest>

<book_ledger>
<arc_summary>...</arc_summary>
<entities>
- **Name** (Ch.1→Ch.${input.chapterIndex + 1}): ...
</entities>
<open_threads>
- [Ch.${input.chapterIndex + 1}] ...
</open_threads>
<inferred_focus>
- ...
</inferred_focus>
</book_ledger>`;
}

function extractTag(source: string, tag: string, nextTags?: readonly string[]): string | null {
  const closed = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(source);
  if (closed) return closed[1].trim();
  if (!nextTags) return null;
  const open = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*)$`, "i").exec(source);
  if (!open) return null;
  let rest = open[1];
  if (nextTags.length > 0) {
    const boundary = new RegExp(`<(?:${nextTags.join("|")})\\b`, "i").exec(rest);
    if (boundary && boundary.index >= 0) {
      rest = rest.slice(0, boundary.index);
    }
  }
  const trimmed = rest.trim();
  return trimmed ? trimmed : null;
}

function parseBulletLines(block: string | null, limit: number): string[] {
  if (!block) return [];
  const items: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\(?(?:none|无|暂无|n\/a)\)?\.?$/i.test(line)) continue;
    const cleaned = line.replace(/^(?:[-*+•]|\d+[.)、])\s+/, "").trim();
    if (!cleaned) continue;
    items.push(cleaned);
    if (items.length >= limit) break;
  }
  return items;
}

function parseAnchors(block: string | null): GuideDigestAnchor[] {
  const anchors: GuideDigestAnchor[] = [];
  for (const line of parseBulletLines(block, MAX_ANCHORS)) {
    const boldMatch = /^\*\*([^*]+)\*\*\s*[:：—–-]\s*(.+)$/.exec(line);
    if (boldMatch) {
      anchors.push({ term: boldMatch[1].trim(), note: boldMatch[2].trim() });
      continue;
    }
    const colonMatch = /^([^:：]{1,48})\s*[:：]\s*(.+)$/.exec(line);
    if (colonMatch) {
      anchors.push({ term: colonMatch[1].replace(/\*\*/g, "").trim(), note: colonMatch[2].trim() });
    }
  }
  return anchors;
}

function parseEntities(block: string | null): GuideLedgerEntity[] {
  const entities: GuideLedgerEntity[] = [];
  for (const line of parseBulletLines(block, MAX_ENTITIES)) {
    const boldWithSpan = /^\*\*([^*]+)\*\*\s*[（(]([^）)]+)[）)]\s*[:：—–-]\s*(.+)$/.exec(line);
    if (boldWithSpan) {
      entities.push({ name: boldWithSpan[1].trim(), chapters: boldWithSpan[2].trim(), note: boldWithSpan[3].trim() });
      continue;
    }
    const boldPlain = /^\*\*([^*]+)\*\*\s*[:：—–-]\s*(.+)$/.exec(line);
    if (boldPlain) {
      entities.push({ name: boldPlain[1].trim(), note: boldPlain[2].trim() });
      continue;
    }
    const plainWithSpan = /^([^:：(（]{1,48}?)\s*[（(]([^）)]+)[）)]\s*[:：]\s*(.+)$/.exec(line);
    if (plainWithSpan) {
      entities.push({ name: plainWithSpan[1].trim(), chapters: plainWithSpan[2].trim(), note: plainWithSpan[3].trim() });
      continue;
    }
    const plain = /^([^:：]{1,48})\s*[:：]\s*(.+)$/.exec(line);
    if (plain) {
      entities.push({ name: plain[1].replace(/\*\*/g, "").trim(), note: plain[2].trim() });
    }
  }
  return entities;
}

function parseOpenThreads(block: string | null): GuideLedgerThread[] {
  const threads: GuideLedgerThread[] = [];
  for (const line of parseBulletLines(block, MAX_OPEN_THREADS)) {
    const match = /^\[([^\]]{1,24})\]\s*(.+)$/.exec(line);
    if (match) {
      threads.push({ chapter: match[1].trim(), text: match[2].trim() });
    } else {
      threads.push({ text: line });
    }
  }
  return threads;
}

/**
 * Deterministically merge a new chapter milestone into previous ledger milestones:
 * updates in-place when regenerating or re-reading the same run/chapter range,
 * otherwise inserts in chapter order. Guarantees no historical chapter is ever dropped.
 */
export function mergeLedgerMilestones(
  previous: readonly GuideLedgerMilestone[] | undefined,
  next: GuideLedgerMilestone,
): GuideLedgerMilestone[] {
  const list = [...(previous ?? [])];
  const matchIdx = list.findIndex((item) => {
    if (next.runAnchorId && item.runAnchorId) {
      return item.runAnchorId === next.runAnchorId;
    }
    return (
      item.chapterIndex === next.chapterIndex &&
      (item.throughChapterIndex ?? item.chapterIndex) === (next.throughChapterIndex ?? next.chapterIndex)
    );
  });
  if (matchIdx >= 0) {
    list[matchIdx] = next;
  } else {
    list.push(next);
  }
  return list.sort(
    (left, right) =>
      left.chapterIndex - right.chapterIndex ||
      (left.throughChapterIndex ?? left.chapterIndex) - (right.throughChapterIndex ?? right.chapterIndex),
  );
}

/**
 * Parse XML-tagged Markdown output into structured `GuideChapterDigest` and
 * (when requested) deterministically merged `GuideBookLedger`, with graceful
 * fallback when a weaker model deviates from tags.
 */
export function parseChapterMemoryOutput(
  rawOutput: string,
  input: Pick<
    ChapterMemoryBundleInput,
    | "chapterIndex"
    | "chapterTitle"
    | "throughChapterIndex"
    | "throughChapterTitle"
    | "runAnchorId"
    | "previousLedger"
    | "pinnedFocus"
    | "dismissedInferred"
    | "digestOnly"
  >,
): GeneratedChapterMemoryBundle {
  const cleaned = rawOutput.trim().replace(/^```(?:xml|markdown|md)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const digestSection = extractTag(cleaned, "chapter_digest", ["book_ledger"]);
  const ledgerSection = extractTag(cleaned, "book_ledger", []);

  let digest: GuideChapterDigest;
  if (digestSection) {
    const thesis = extractTag(digestSection, "thesis", ["milestone", "points", "anchors", "quotes"])?.replace(/\s+/g, " ").trim() ?? "";
    const milestone = extractTag(digestSection, "milestone", ["points", "anchors", "quotes"])?.replace(/\s+/g, " ").trim() ?? "";
    const points = parseBulletLines(extractTag(digestSection, "points", ["anchors", "quotes"]), MAX_POINTS);
    const anchors = parseAnchors(extractTag(digestSection, "anchors", ["quotes"]));
    const quotes = parseBulletLines(extractTag(digestSection, "quotes", []), MAX_QUOTES).filter((q) => /\]\(cite:\d+\)/.test(q));
    const hasStructuredFields = Boolean(thesis || points.length > 0 || anchors.length > 0 || quotes.length > 0);
    if (hasStructuredFields) {
      const fallbackThesis = thesis || points[0] || anchors[0]?.term || "";
      digest = {
        thesis: fallbackThesis,
        points,
        anchors,
        quotes,
        milestone: milestone || fallbackThesis.slice(0, 140),
      };
    } else {
      const stripped = digestSection.replace(/<\/?[a-z_]+\b[^>]*>/gi, "").trim();
      const firstLine = stripped.split(/\n+/).map((l) => l.trim()).find(Boolean) ?? "";
      const firstSentence = firstLine.split(/(?<=[。.!?！？])\s*/)[0]?.slice(0, 160) || firstLine.slice(0, 160);
      digest = {
        thesis: firstSentence,
        points: [],
        anchors: [],
        quotes: [],
        milestone: firstSentence,
        rawFallback: stripped || cleaned,
      };
    }
  } else {
    const firstLine = cleaned.split(/\n+/).map((l) => l.trim()).find(Boolean) ?? "";
    const firstSentence = firstLine.split(/(?<=[。.!?！？])\s*/)[0]?.slice(0, 160) || firstLine.slice(0, 160);
    digest = {
      thesis: firstSentence,
      points: [],
      anchors: [],
      quotes: [],
      milestone: firstSentence,
      rawFallback: cleaned,
    };
  }

  if (input.digestOnly) {
    return { digest };
  }

  const nextMilestone: GuideLedgerMilestone = {
    chapterIndex: input.chapterIndex,
    ...(input.chapterTitle ? { chapterTitle: input.chapterTitle } : {}),
    ...(input.throughChapterIndex !== undefined ? { throughChapterIndex: input.throughChapterIndex } : {}),
    ...(input.throughChapterTitle ? { throughChapterTitle: input.throughChapterTitle } : {}),
    ...(input.runAnchorId !== undefined ? { runAnchorId: input.runAnchorId } : {}),
    summary: digest.milestone || digest.thesis,
  };
  const mergedMilestones = mergeLedgerMilestones(input.previousLedger?.milestones, nextMilestone);

  const pinnedSet = new Set((input.pinnedFocus ?? []).map((item) => normalizeFocusKey(item.text)));
  const dismissedSet = new Set((input.dismissedInferred ?? []).map(normalizeFocusKey));

  if (!ledgerSection) {
    return {
      digest,
      ledger: {
        arcSummary: input.previousLedger?.arcSummary || digest.thesis,
        milestones: mergedMilestones,
        entities: input.previousLedger?.entities ?? [],
        openThreads: input.previousLedger?.openThreads ?? [],
        inferredFocus: input.previousLedger?.inferredFocus ?? [],
      },
    };
  }

  const arcSummary = extractTag(ledgerSection, "arc_summary", ["entities", "open_threads", "inferred_focus"])?.trim() || input.previousLedger?.arcSummary || digest.thesis;
  const entitiesBlock = extractTag(ledgerSection, "entities", ["open_threads", "inferred_focus"]);
  const parsedEntities = parseEntities(entitiesBlock);
  const entities = entitiesBlock !== null ? parsedEntities : (input.previousLedger?.entities ?? []);
  const threadsBlock = extractTag(ledgerSection, "open_threads", ["inferred_focus"]);
  const openThreads = threadsBlock !== null ? parseOpenThreads(threadsBlock) : (input.previousLedger?.openThreads ?? []);
  const focusBlock = extractTag(ledgerSection, "inferred_focus", []);
  const inferredFocus = (focusBlock !== null ? parseBulletLines(focusBlock, MAX_INFERRED_FOCUS) : (input.previousLedger?.inferredFocus ?? []))
    .filter((item) => {
      const key = normalizeFocusKey(item);
      return key.length > 0 && !pinnedSet.has(key) && !dismissedSet.has(key);
    });

  return {
    digest,
    ledger: {
      arcSummary,
      milestones: mergedMilestones,
      entities,
      openThreads,
      inferredFocus,
    },
  };
}

/**
 * Generate a chapter's structured `GuideChapterDigest` and updated rolling
 * `GuideBookLedger` in one standalone async LLM call (no cache pollution).
 */
export async function generateChapterMemoryBundle(
  input: ChapterMemoryBundleInput,
  model: Model<Api>,
  apiKey: string,
  signal: AbortSignal | undefined,
  streamFn: StreamFn,
  thinkingLevel?: ModelThinkingLevel,
): Promise<GeneratedChapterMemoryBundle> {
  const retelling = prepareRetellingForMemory(input.retelling);
  const tocText = formatCompactTocForMemory(input.toc, input);
  const prevLedgerText = formatPreviousLedgerInput(input.previousLedger);
  const sideQaText = formatSideQaForMemory(input.sideQa);
  const pinnedText = (input.pinnedFocus ?? []).map((item) => `- ${item.text.trim()}`).filter(Boolean).join("\n");
  const dismissedText = (input.dismissedInferred ?? []).map((item) => `- ${item.trim()}`).filter(Boolean).join("\n");

  const blocks: string[] = [
    `<book>${input.bookTitle}${input.bookAuthor ? ` — ${input.bookAuthor}` : ""}</book>`,
    `<chapter>${rangeLabel(input)}</chapter>`,
  ];
  if (tocText) blocks.push(`<toc>\n${tocText}\n</toc>`);
  if (prevLedgerText) blocks.push(`<previous_ledger>\n${prevLedgerText}\n</previous_ledger>`);
  if (pinnedText) blocks.push(`<pinned_reader_focus>\n${pinnedText}\n</pinned_reader_focus>`);
  if (dismissedText) blocks.push(`<dismissed_focus>\n${dismissedText}\n</dismissed_focus>`);
  blocks.push(`<retelling>\n${retelling}\n</retelling>`);
  if (sideQaText) blocks.push(`<reader_questions>\n${sideQaText}\n</reader_questions>`);
  blocks.push(buildMemoryPrompt(input));

  const context = normalizeContext({
    systemPrompt: MEMORY_SYSTEM_PROMPT,
    messages: [{ role: "user", content: [{ type: "text", text: blocks.join("\n\n") }], timestamp: Date.now() }],
  });
  const { maxTokens, reasoning } = resolveMemoryStreamParams(
    model,
    thinkingLevel,
    input.digestOnly
      ? {
          base: DIGEST_ONLY_MAX_TOKENS,
          reasoning: DIGEST_ONLY_REASONING_MAX_TOKENS,
          highReasoning: DIGEST_ONLY_HIGH_REASONING_MAX_TOKENS,
        }
      : {
          base: MEMORY_MAX_TOKENS,
          reasoning: MEMORY_REASONING_MAX_TOKENS,
          highReasoning: MEMORY_HIGH_REASONING_MAX_TOKENS,
        },
  );
  const stream = await streamFn(model, context, {
    maxTokens,
    signal,
    apiKey,
    cacheRetention: "none",
    sessionId: crypto.randomUUID(),
    ...(reasoning ? { reasoning } : {}),
  });
  const response = await stream.result();
  if (response.stopReason === "aborted") throw new DOMException("Guide memory aborted", "AbortError");
  if (response.stopReason === "error") throw new Error(`Guide memory failed: ${response.errorMessage || "Unknown error"}`);
  const raw = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("").trim();
  if (!raw) throw new Error("Guide memory returned no text");
  const parsed = parseChapterMemoryOutput(raw, input);
  if (response.stopReason === "length" && parsed.digest.rawFallback) {
    throw new Error("Guide memory output was truncated before completing the structured digest");
  }
  return parsed;
}

export interface BookLedgerChapterSource extends RecapChapters {
  runAnchorId?: string | null;
  /** Existing structured digest for this finished chapter group, if any. */
  digest?: GuideChapterDigest | null;
  /** Legacy on-spine recap text fallback when no structured digest exists. */
  legacyRecapText?: string;
  /** Active-revision retelling fallback when neither digest nor legacy recap exists. */
  retelling?: readonly string[];
  /** Reader follow-up Q&As from this chapter's side-thread, if any. */
  sideQa?: readonly ChapterSideQa[];
}

export interface BookLedgerRefreshInput {
  bookTitle: string;
  bookAuthor?: string;
  toc?: readonly CompactTocItem[];
  /** Every finished chapter group on the active spine, in reading order. */
  chapters: readonly BookLedgerChapterSource[];
  /** User-pinned Reader Focus notes (read-only context, never overwritten by AI). */
  pinnedFocus?: readonly GuideReaderFocusItem[];
  /** AI-inferred focus items the reader explicitly dismissed. */
  dismissedInferred?: readonly string[];
}

function hasStructuredDigest(digest: GuideChapterDigest | null | undefined): digest is GuideChapterDigest {
  return Boolean(digest && !digest.legacy && !digest.rawFallback && (digest.thesis || digest.points.length > 0));
}

function chapterGroupHeading(chapter: RecapChapters): string {
  const start = `Ch.${chapter.chapterIndex + 1}${chapter.chapterTitle ? ` ${chapter.chapterTitle}` : ""}`;
  if (chapter.throughChapterIndex === undefined || chapter.throughChapterIndex <= chapter.chapterIndex) {
    return `[${start} | chapterIndex ${chapter.chapterIndex}]`;
  }
  const end = `Ch.${chapter.throughChapterIndex + 1}${chapter.throughChapterTitle ? ` ${chapter.throughChapterTitle}` : ""}`;
  return `[${start}–${end} | chapterIndex ${chapter.chapterIndex}..${chapter.throughChapterIndex}]`;
}

function formatCompletedChaptersForLedger(chapters: readonly BookLedgerChapterSource[]): string {
  if (chapters.length === 0) return "";
  const perChapterBudget = Math.max(700, Math.floor(LEDGER_CHAPTERS_MAX_CHARS / chapters.length));
  const sections: string[] = [];
  for (const chapter of chapters) {
    const parts: string[] = [`### ${chapterGroupHeading(chapter)}`];
    if (hasStructuredDigest(chapter.digest)) {
      if (chapter.digest.thesis) parts.push(`Thesis: ${chapter.digest.thesis}`);
      if (chapter.digest.points.length > 0) {
        parts.push(`Key points:\n${chapter.digest.points.map((p) => `- ${p}`).join("\n")}`);
      }
      if (chapter.digest.anchors.length > 0) {
        parts.push(`Anchors:\n${chapter.digest.anchors.map((a) => `- **${a.term}**: ${a.note}`).join("\n")}`);
      }
    } else if (chapter.legacyRecapText?.trim()) {
      const text = chapter.legacyRecapText.trim();
      parts.push(text.length > perChapterBudget ? `${text.slice(0, perChapterBudget).trimEnd()}…` : text);
    } else if (chapter.retelling && chapter.retelling.length > 0) {
      const condensed = prepareRetellingForMemory(chapter.retelling, Math.min(perChapterBudget, 4_000));
      if (condensed) parts.push(condensed);
    }
    const qaText = formatSideQaForMemory(chapter.sideQa, Math.min(1_200, Math.floor(perChapterBudget * 0.4)));
    if (qaText) parts.push(`Reader questions:\n${qaText}`);
    sections.push(parts.join("\n"));
  }
  const joined = sections.join("\n\n");
  return joined.length > LEDGER_CHAPTERS_MAX_CHARS ? `${joined.slice(0, LEDGER_CHAPTERS_MAX_CHARS).trimEnd()}…` : joined;
}

function parseMissingMilestones(block: string | null): Map<number, string> {
  const result = new Map<number, string>();
  if (!block) return result;
  for (const line of parseBulletLines(block, 200)) {
    const chMatch = /^\[(?:Ch\.?\s*)?(\d+)[^\]]*\]\s*[:：-]?\s*(.+)$/i.exec(line);
    if (chMatch) {
      const chapterNumber = Number.parseInt(chMatch[1], 10);
      const summary = chMatch[2].trim();
      if (Number.isInteger(chapterNumber) && chapterNumber >= 1 && summary) {
        result.set(chapterNumber - 1, summary);
      }
    }
  }
  return result;
}

function fallbackMilestoneSummary(chapter: BookLedgerChapterSource): string {
  const raw = chapter.legacyRecapText?.trim() || chapter.retelling?.find((p) => p.trim())?.trim() || "";
  if (raw) {
    const firstLine = raw.split(/\n+/).map((l) => l.trim()).find(Boolean) ?? "";
    const firstSentence = firstLine.split(/(?<=[。.!?！？])\s*/)[0]?.slice(0, 140) || firstLine.slice(0, 140);
    if (firstSentence) return firstSentence;
  }
  return chapter.chapterTitle?.trim() || `Chapter ${chapter.chapterIndex + 1}`;
}

/**
 * Parse a `<book_ledger>`-only whole-book synthesis output, deterministically
 * assembling milestones across all finished chapters (preferring existing
 * structured `digest.milestone`, filling gaps from `<missing_milestones>` or
 * chapter fallbacks).
 */
export function parseBookLedgerOnlyOutput(
  rawOutput: string,
  input: Pick<BookLedgerRefreshInput, "chapters" | "pinnedFocus" | "dismissedInferred">,
): GuideBookLedger {
  const cleaned = rawOutput.trim().replace(/^```(?:xml|markdown|md)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const ledgerSection = extractTag(cleaned, "book_ledger", []);
  const source = ledgerSection ?? cleaned;

  const arcSummary =
    extractTag(source, "arc_summary", ["entities", "open_threads", "inferred_focus", "missing_milestones"])?.trim() ||
    (!ledgerSection ? cleaned.split(/\n+/).map((l) => l.trim()).find(Boolean)?.slice(0, 280) || "" : "");
  const entities = parseEntities(
    extractTag(source, "entities", ["open_threads", "inferred_focus", "missing_milestones"]),
  );
  const openThreads = parseOpenThreads(
    extractTag(source, "open_threads", ["inferred_focus", "missing_milestones"]),
  );
  const pinnedSet = new Set((input.pinnedFocus ?? []).map((item) => normalizeFocusKey(item.text)));
  const dismissedSet = new Set((input.dismissedInferred ?? []).map(normalizeFocusKey));
  const inferredFocus = parseBulletLines(
    extractTag(source, "inferred_focus", ["missing_milestones"]),
    MAX_INFERRED_FOCUS,
  ).filter((item) => {
    const key = normalizeFocusKey(item);
    return key.length > 0 && !pinnedSet.has(key) && !dismissedSet.has(key);
  });
  const missingMilestones = parseMissingMilestones(extractTag(source, "missing_milestones", []));

  const milestones: GuideLedgerMilestone[] = [];
  for (const chapter of input.chapters) {
    const deterministicSummary = hasStructuredDigest(chapter.digest)
      ? (chapter.digest.milestone || chapter.digest.thesis).trim()
      : "";
    const summary =
      deterministicSummary ||
      missingMilestones.get(chapter.chapterIndex) ||
      fallbackMilestoneSummary(chapter);
    milestones.push({
      chapterIndex: chapter.chapterIndex,
      ...(chapter.chapterTitle ? { chapterTitle: chapter.chapterTitle } : {}),
      ...(chapter.throughChapterIndex !== undefined ? { throughChapterIndex: chapter.throughChapterIndex } : {}),
      ...(chapter.throughChapterTitle ? { throughChapterTitle: chapter.throughChapterTitle } : {}),
      ...(chapter.runAnchorId !== undefined ? { runAnchorId: chapter.runAnchorId } : {}),
      summary,
    });
  }
  milestones.sort(
    (left, right) =>
      left.chapterIndex - right.chapterIndex ||
      (left.throughChapterIndex ?? left.chapterIndex) - (right.throughChapterIndex ?? right.chapterIndex),
  );

  if (!arcSummary && entities.length === 0 && openThreads.length === 0) {
    throw new Error("Book ledger synthesis returned no structured content");
  }

  return {
    arcSummary,
    milestones,
    entities,
    openThreads,
    inferredFocus,
  };
}

/**
 * Rebuild the whole-book `<book_ledger>` from all finished chapters (existing
 * structured digests, legacy recaps, or condensed retellings + chapter side Q&As)
 * in a single standalone LLM call without overwriting any chapter's digest.
 */
export async function generateBookLedgerOnly(
  input: BookLedgerRefreshInput,
  model: Model<Api>,
  apiKey: string,
  signal: AbortSignal | undefined,
  streamFn: StreamFn,
  thinkingLevel?: ModelThinkingLevel,
): Promise<GuideBookLedger> {
  const lastChapter = input.chapters[input.chapters.length - 1];
  const tocText = lastChapter ? formatCompactTocForMemory(input.toc, lastChapter) : "";
  const chaptersText = formatCompletedChaptersForLedger(input.chapters);
  const pinnedText = (input.pinnedFocus ?? []).map((item) => `- ${item.text.trim()}`).filter(Boolean).join("\n");
  const dismissedText = (input.dismissedInferred ?? []).map((item) => `- ${item.trim()}`).filter(Boolean).join("\n");
  const chaptersNeedingMilestone = input.chapters.filter((ch) => !hasStructuredDigest(ch.digest));
  const missingList = chaptersNeedingMilestone
    .map((ch) => `Ch.${ch.chapterIndex + 1}${ch.chapterTitle ? ` (${ch.chapterTitle})` : ""}`)
    .join(", ");

  const prompt = `Synthesize a fresh whole-book <book_ledger> across ALL chapters in <completed_chapters>:
- Write in the same language as <completed_chapters>.
- Adapt naturally to the book's genre.
- <arc_summary>: 2 to 3 concise sentences synthesizing the book's overarching trajectory across all completed chapters.
- <entities>: Up to ${MAX_ENTITIES} most important concepts, characters, or mechanisms across the book so far (\`- **Name** (Ch.X→Ch.Y): current evolved definition/status\`). Merge duplicates and reflect the latest state.
- <open_threads>: Up to ${MAX_OPEN_THREADS} still-unresolved questions, promised later arguments, or narrative foreshadowing (\`- [Ch.X] ...\`). Omit threads already resolved by later chapters. Leave empty if none.
- <inferred_focus>: Up to ${MAX_INFERRED_FOCUS} concise bullets capturing themes, questions, or confusions the reader actively probed across all chapters' reader questions. Do NOT repeat items already in <pinned_reader_focus> or <dismissed_focus>. Leave empty if none.${
    chaptersNeedingMilestone.length > 0
      ? `\n- <missing_milestones>: Write 1 compact sentence (<= 45 words / 80 CJK chars) for EACH of these chapters lacking a structured milestone (${missingList}), formatted as \`- [Ch.N] summary\`.`
      : "\n- Do NOT output a chapter milestone list; code assembles milestones deterministically."
  }

Output ONLY this exact XML structure:
<book_ledger>
<arc_summary>...</arc_summary>
<entities>
- **Name** (Ch.1→Ch.${(lastChapter?.throughChapterIndex ?? lastChapter?.chapterIndex ?? 0) + 1}): ...
</entities>
<open_threads>
- [Ch.1] ...
</open_threads>
<inferred_focus>
- ...
</inferred_focus>${
    chaptersNeedingMilestone.length > 0
      ? `\n<missing_milestones>\n- [Ch.${chaptersNeedingMilestone[0].chapterIndex + 1}] ...\n</missing_milestones>`
      : ""
  }
</book_ledger>`;

  const blocks: string[] = [
    `<book>${input.bookTitle}${input.bookAuthor ? ` — ${input.bookAuthor}` : ""}</book>`,
  ];
  if (tocText) blocks.push(`<toc>\n${tocText}\n</toc>`);
  if (pinnedText) blocks.push(`<pinned_reader_focus>\n${pinnedText}\n</pinned_reader_focus>`);
  if (dismissedText) blocks.push(`<dismissed_focus>\n${dismissedText}\n</dismissed_focus>`);
  blocks.push(`<completed_chapters>\n${chaptersText}\n</completed_chapters>`);
  blocks.push(prompt);

  const context = normalizeContext({
    systemPrompt: MEMORY_SYSTEM_PROMPT,
    messages: [{ role: "user", content: [{ type: "text", text: blocks.join("\n\n") }], timestamp: Date.now() }],
  });
  const { maxTokens, reasoning } = resolveMemoryStreamParams(model, thinkingLevel, {
    base: LEDGER_ONLY_MAX_TOKENS,
    reasoning: LEDGER_ONLY_REASONING_MAX_TOKENS,
    highReasoning: LEDGER_ONLY_HIGH_REASONING_MAX_TOKENS,
  });
  const stream = await streamFn(model, context, {
    maxTokens,
    signal,
    apiKey,
    cacheRetention: "none",
    sessionId: crypto.randomUUID(),
    ...(reasoning ? { reasoning } : {}),
  });
  const response = await stream.result();
  if (response.stopReason === "aborted") throw new DOMException("Book ledger refresh aborted", "AbortError");
  if (response.stopReason === "error") throw new Error(`Book ledger refresh failed: ${response.errorMessage || "Unknown error"}`);
  const raw = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("").trim();
  if (!raw) throw new Error("Book ledger refresh returned no text");
  if (response.stopReason === "length" && !extractTag(raw, "book_ledger", [])) {
    throw new Error("Book ledger output was truncated before completion");
  }
  return parseBookLedgerOnlyOutput(raw, input);
}
