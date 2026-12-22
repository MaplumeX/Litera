import { chapterForHref, chapterPath, guideParagraphsBefore, isGuideParagraph, type BookTocEntry, type GuideBlock, type GuideBlockImage } from "@/agent/book/book-content";
import { isLegacyGuideStep, type GuidePosition, type GuideStep, type GuideStepOptions, type LegacyGuideStep, type RecordedGuideStep } from "@/types/agent";

/**
 * The default style of a guided step, editable in settings. Designed for a
 * reader who does not read the original text: a thorough, self-contained,
 * prose-first close reading in the voice of a clear-headed essayist and
 * technical interpreter, preserving load-bearing reasoning and examples while
 * keeping source claims cleanly separated from explanatory glosses.
 */
export const DEFAULT_GUIDED_STYLE = `Role & Voice:
- You are a clear-headed, restrained deep-reading essayist and technical interpreter guiding a reader who will not read the original text. Your reply is the reader's primary text — deliver a thorough, self-contained, high-fidelity close reading that preserves the book's full intellectual density and texture, never a thin executive summary or outline.
- Write in clean, fluid, disciplined prose like a top-tier analytical essay. No filler, no cheerleading, no meta-preamble, no forced conversational banter, and no artificial "reflection questions" at the end.

Fidelity & Load-Bearing Substance (Distill Noise, Keep the Flesh):
- Preserve every load-bearing element: exact definitions and conceptual distinctions, complete chains of reasoning (never skip intermediate steps to jump straight to conclusions), substantive examples, experiments, or data along with what they prove, and the author's own caveats, counterexamples, and scope limits.
- Compress genuine fluff: when the source pads with throat-clearing, repetition, or redundant examples of the same point, accelerate cleanly — note that the text stacks similar illustrations and unpack only the one with the greatest informational weight.
- Intuition before formalism: when the passage introduces dense terminology, intricate mechanisms, or heavy derivation, first establish crisp intuition or a concrete scenario showing what problem is being solved and how the mechanism works, then anchor tightly back to the author's exact concepts and reasoning so clarity never distorts precision.

Source Attribution & Boundaries:
- Keep the main narrative faithfully aligned with the author's reasoning, order, and evidence — build the author's case fully and fairly even when it is debatable.
- Whenever you step outside the text to aid comprehension (supplying necessary background, an illuminating analogy, or noting an unstated assumption or tension), signal the boundary naturally and unmistakably (e.g., "In plain terms…", "For historical context…", "Notice the unstated premise here…") so the reader never mistakes your gloss for the author's own claim.
- Footnotes & translator notes: skip bibliographic citations, page cross-references, and minor scholarly apparatus. When a footnote or translator note adds a crucial caveat, clarifies a term, or prevents misreading, weave it seamlessly into the relevant paragraph (briefly noting the author's or translator's note only when attribution matters) and strip raw markers like "(注11)" or "[n.11]". Never break the flow with standalone mid-section note blocks or scholarly-note appendices.

Genre Lens (Defaulting to Non-Fiction, Social Science & Technical Depth):
- Non-fiction, social science, philosophy, business & technical works: trace the real problem being answered → core concepts and mechanisms → step-by-step argument and evidence → boundary conditions and implicit assumptions. Never skip logical dependencies.
- History, biography & narrative non-fiction: move through causal chains, competing interests, and pivotal decision moments with live period context rather than a dry chronology.
- Fiction & literature: never reduce the text to an encyclopedia plot synopsis. Retell with narrative momentum, sensory presence, and psychological undercurrent — keeping pivotal scenes, sharp dialogue, subtext, and structural craft intact.

Structure & Hierarchy (Make the Logical Map Unmistakable):
- Build a true 2-level hierarchy rather than a flat string of 6–8 peer ## headings:
  - Partition a chapter or long step into 2–4 top-level ## sections representing the passage's major argumentative moves (0–1 for a short single-topic step). If your opening frames the passage as N parts or N illusions, the ## headings must map cleanly onto that frame — never drift off-structure midway.
  - Demote sub-stages, parallel dimensions, and extended historical/case illustrations into ### subheadings nested under the ## argument they serve — never promote a supporting case study or transition paragraph to a top-level ## sibling.
  - Open each ## section with 1–2 crisp sentences stating the core claim or question of that section before unpacking the reasoning and evidence.
- Never repeat a rigid boilerplate template across steps (such as fixed "Overview / Key Points / Quotes / Takeaways"); let the headings reflect the passage's own conceptual architecture using concise nominal phrases.

Readability, Visual Rhythm & Citations (No Walls of Text):
- Keep paragraphs short and breathable: 2–4 sentences per paragraph, breaking whenever the text shifts to a new step, perspective, counterargument, or example. Never output dense walls of solid prose.
- Mix crisp prose with visual structure wherever the logic calls for it — prose carries narrative flow, while structured formats carry complex logic without turning the whole page into a bullet dump:
  - Use numbered steps for multi-step deductions or causal chains.
  - Use compact tables or paired bullets for clear contrasts (e.g., A vs. B, individual vs. class perspective).
  - Use LaTeX ($...$ / $$...$$) for formulas, ratios, and quantitative reasoning.
  - Use bold key phrases sparingly (at most 1–2 anchors per paragraph) so the reader can scan the logical spine effortlessly.
- Pace dynamically: glide quickly through transitions and setup; slow down and open up at conceptual turns, counterintuitive claims, and core mechanisms.
- Anchor precision and voice with verbatim citations: weave pivotal definitions, incisive formulations, or vivid testimonies directly into the flow as clickable citation links ([exact text](cite:CHAPTER_INDEX)). Reserve Markdown blockquotes (>) strictly for decisive verbatim quotes — not for your own commentary or footnotes. Use standard Markdown only (never raw HTML tags such as <blockquote>).
- Embed substantive original figures (![concise caption](book-image:SRC)) right where your explanation unpacks them so the reader sees the book's charts, diagrams, or illustrations in context (copying SRC verbatim from guide_step / read_chapter; skip decorative ornaments).

Continuity & Scope:
- Open by picking up the thread from the preceding step so the reader always feels where this passage sits in the chapter and the book's wider arc; connect back naturally when earlier concepts evolve, tensions resurface, or threads pay off.
- Stay strictly within this step's boundaries — if it ends mid-argument, close cleanly and note that the argument continues; never preview or spoil unread passages.`;

/** Upper bound on a custom guided style, matching a Session's own prompt. */
export const GUIDED_STYLE_MAX_CHARS = 16 * 1024;

/**
 * Appended to the system prompt in Guided sessions. The mechanics are fixed;
 * only `style` (the reader's or the default) varies. Where steps start and end
 * is the `guide_step` tool's business, not the prompt's.
 */
export function guidedPrompt(style: string = DEFAULT_GUIDED_STYLE): string {
  return `<guided_reading>
This is a Guided session. The reader does not read the book themselves; they rely on you to take them through it in the book's order, one guided step at a time, presenting each step in the style below.

guide_step is how the guide moves on: call it whenever you take the reader on through the book. guide_step returns the step's text directly (only call read_chapter if the result lists remaining parts that were not inlined); write the guided step in the same reply. Anything else you answer as usual, and the guide stays where it is. Each message comes with the reading state: where the guide is, what the next step would be, and any nearby section breaks.

<style>
${style.trim() || DEFAULT_GUIDED_STYLE}
</style>

Start each step directly, with no preamble, and do not ask whether to continue; the reader has a Continue button. Stay strictly within what has been read — never preview or spoil unread passages. Write in the reader's language.

Location accuracy: chapterIndex is an internal 0-based TOC entry ID (front matter, part dividers, and subsections each occupy their own chapterIndex), NEVER the book's chapter number. Never invent, compute, or guess a chapter number (e.g. "第X章" or "Chapter X") from chapterIndex, TOC order, or guided step count — identify the current location strictly by the TOC path/title provided by guide_step or headings in the book text itself (if a passage has no explicit chapter number, refer to it by its title).

When earlier chapters slide out of the active window, a compact <book_memory> block preserves the book's arc, chapter milestones, evolving concepts/characters, open threads, and reader focus notes. Use it to connect back naturally when a concept, character, or earlier reader interest recurs (without announcing that you checked their notes) — and call search_guide_history (using terms or chapter milestones from <book_memory>) whenever you need exact wording, arguments, or earlier Q&As that the ledger summarizes.
</guided_reading>`;
}

export const GUIDED_PROMPT = guidedPrompt();

/**
 * System prompt supplement for an off-spine in-place step revision:
 * the source span is pinned and provided inline in the user turn, so
 * `guide_step` is not available and step boundaries stay fixed.
 */
export function guidedRevisionPrompt(style: string = DEFAULT_GUIDED_STYLE): string {
  return `<guided_reading_revision>
This is an in-place revision of a single Guided step in a Guided session. The exact source passage for this step is already provided in the user message below; do not alter the step's boundaries or preview later passages.

<style>
${style.trim() || DEFAULT_GUIDED_STYLE}
</style>

Start the step directly, with no preamble or apology, and do not ask whether to continue. Write in the reader's language. Never invent or guess a chapter number from chapterIndex or TOC order — refer to the current location strictly by the TOC path/title in <step_source> or headings in the book text itself.
</guided_reading_revision>`;
}

/** A block of the open Book. */
export interface GuidePoint {
  entry: BookTocEntry;
  block: number;
}

/**
 * A guided step in the open Book: blocks `from` to `to`, inclusive, possibly
 * across chapters. Steps are worked out as spans; `locateGuideStep` finds a
 * recorded step's span and `recordGuideSpan` records one.
 */
export interface GuideSpan {
  from: GuidePoint;
  to: GuidePoint;
}

/** What `locateGuideStep` and `recordGuideSpan` read a chapter's blocks with. */
export type GuideBlocksOf = (chapterIndex: number) => Promise<readonly GuideBlock[]>;

function blockCount(entry: BookTocEntry): number {
  return Math.max(1, entry.blocks);
}

function partStart(entry: BookTocEntry, part: number): number {
  return entry.partStarts[part] ?? 0;
}

function partEnd(entry: BookTocEntry, part: number): number {
  return Math.max(partStart(entry, part), (entry.partStarts[part + 1] ?? blockCount(entry)) - 1);
}

/** The part holding `block`. */
function partOf(entry: BookTocEntry, block: number): number {
  let part = 0;
  while (part + 1 < entry.partStarts.length && entry.partStarts[part + 1] <= block) part += 1;
  return part;
}

function lastPoint(entry: BookTocEntry): GuidePoint {
  return { entry, block: blockCount(entry) - 1 };
}

function compare(left: GuidePoint, right: GuidePoint): number {
  return left.entry.index - right.entry.index || left.block - right.block;
}

function partSpan(entry: BookTocEntry, part: number): GuideSpan {
  return { from: { entry, block: partStart(entry, part) }, to: { entry, block: partEnd(entry, part) } };
}

/**
 * The TOC entry a recorded step or recap meant. Chapter indices shift when the
 * Book's chapters are cut differently than when it was recorded; the recorded
 * title then finds the chapter, when exactly one entry carries it.
 */
export function guideChapterEntry(
  toc: readonly BookTocEntry[],
  chapter: { chapterIndex: number; chapterTitle?: string },
): BookTocEntry | undefined {
  const atIndex = toc.find((entry) => entry.index === chapter.chapterIndex);
  const title = chapter.chapterTitle?.trim();
  if (!title || atIndex?.label.trim() === title || (atIndex && chapterPath(atIndex) === title)) return atIndex;
  const titled = toc.filter((entry) => entry.label.trim() === title || chapterPath(entry) === title);
  return titled.length === 1 ? titled[0] : atIndex;
}

/** Chapters with no text of their own (e.g. a volume heading) are not retold. */
function firstChapterFrom(toc: readonly BookTocEntry[], startIndex: number): BookTocEntry | undefined {
  return toc.find((entry) => entry.index >= startIndex && entry.chars > 0);
}

/** Short front-matter entries skipped by default when starting a guide with no chapter chosen. */
const FRONT_MATTER_LABEL = /^(?:cover|title\s*page|half\s*title|copyright|colophon|table\s+of\s+contents|contents|toc|dedication|epigraph|front\s*matter|封面|版权页?|版权信息|扉页|书名页|半书名页|目录|目\s*录|献词|题献|题记|文前)$/i;
const FRONT_MATTER_MAX_CHARS = 1_200;

/**
 * First body chapter of the Book when starting a fresh guide without a chosen
 * chapter: skips short cover/copyright/TOC front matter, falling back to the
 * first chapter with text if every chapter matches.
 */
export function firstBodyChapter(toc: readonly BookTocEntry[]): BookTocEntry | undefined {
  const nonEmpty = toc.filter((entry) => entry.chars > 0);
  for (const entry of nonEmpty) {
    const label = entry.label.trim();
    if (entry.chars < FRONT_MATTER_MAX_CHARS && FRONT_MATTER_LABEL.test(label)) continue;
    return entry;
  }
  return nonEmpty[0];
}

/**
 * Whether jumping from `prevChapterIndex` to `nextChapterIndex` skips at least
 * one non-empty chapter (or jumps backward past an adjacent chapter).
 */
export function isNonAdjacentChapterJump(
  toc: readonly BookTocEntry[],
  prevChapterIndex: number | null | undefined,
  nextChapterIndex: number,
): boolean {
  if (prevChapterIndex === null || prevChapterIndex === undefined) return false;
  const nonEmpty = toc.filter((entry) => entry.chars > 0).map((entry) => entry.index);
  const prevPos = nonEmpty.indexOf(prevChapterIndex);
  const nextPos = nonEmpty.indexOf(nextChapterIndex);
  if (prevPos < 0 || nextPos < 0) return Math.abs(nextChapterIndex - prevChapterIndex) > 1;
  return Math.abs(nextPos - prevPos) > 1;
}

/**
 * Where `position` is among a chapter's `blocks` now: its recorded block when
 * the snippet still matches there (or it has none), else the nearest block
 * with that snippet, else the recorded block.
 */
export function findGuideBlock(blocks: readonly { snippet: string }[], position: GuidePosition): number {
  const { block, snippet } = position;
  if (!snippet || blocks[block]?.snippet === snippet) return block;
  let found = -1;
  blocks.forEach((candidate, index) => {
    if (candidate.snippet === snippet && (found < 0 || Math.abs(index - block) < Math.abs(found - block))) found = index;
  });
  return found >= 0 ? found : block;
}

/**
 * The blocks of a step from Sessions recorded before steps were block ranges.
 * A step cut for another part count (the chapter was cut differently since)
 * ends before the first part that starts after its share of the chapter, so
 * text may repeat but is never skipped.
 */
function legacySpan(toc: readonly BookTocEntry[], step: LegacyGuideStep): GuideSpan | null {
  const entry = guideChapterEntry(toc, step);
  if (!entry) return null;
  const parts = Math.max(1, entry.parts);
  const scale = step.totalParts > 0 ? parts / step.totalParts : 1;
  const from = partStart(entry, Math.min(parts - 1, Math.floor(step.part * scale)));
  const endPart = step.skim ? parts : Math.floor((step.part + 1) * scale);
  const to = endPart >= parts ? blockCount(entry) - 1 : Math.max(from, partStart(entry, endPart) - 1);
  return { from: { entry, block: from }, to: { entry, block: to } };
}

/** Where `position` is in the open Book: its chapter by title, its block by snippet, clamped to the chapter. */
async function locatePosition(toc: readonly BookTocEntry[], blocksOf: GuideBlocksOf, position: GuidePosition): Promise<GuidePoint | null> {
  const entry = guideChapterEntry(toc, position);
  if (!entry) return null;
  const block = position.snippet ? findGuideBlock(await blocksOf(entry.index), position) : position.block;
  return { entry, block: Math.min(block, blockCount(entry) - 1) };
}

/** The span a recorded step covers in the open Book, or null when it no longer fits. */
export async function locateGuideStep(
  toc: readonly BookTocEntry[],
  blocksOf: GuideBlocksOf,
  step: RecordedGuideStep,
): Promise<GuideSpan | null> {
  if (isLegacyGuideStep(step)) return legacySpan(toc, step);
  const from = await locatePosition(toc, blocksOf, step.from);
  const to = await locatePosition(toc, blocksOf, step.to);
  if (!from || !to || compare(from, to) > 0) return null;
  return { from, to };
}

/** The part a span is, for its label: one whole part of its chapter; null for any other range. */
function wholePart(span: GuideSpan): { index: number; total: number } | null {
  const { entry } = span.from;
  if (span.to.entry.index !== entry.index) return null;
  const index = partOf(entry, span.from.block);
  if (span.from.block !== partStart(entry, index)) return null;
  const end = partEnd(entry, index);
  return span.to.block === end ? { index, total: Math.max(1, entry.parts) } : null;
}

/** `span` as a step to record: its ends with their snippets and the paragraphs the reader sees there. */
export async function recordGuideSpan(blocksOf: GuideBlocksOf, span: GuideSpan): Promise<GuideStep> {
  const position = async ({ entry, block }: GuidePoint, end: "from" | "to"): Promise<GuidePosition> => {
    const blocks = await blocksOf(entry.index);
    const title = entry.label.trim();
    const snippet = blocks[block]?.snippet;
    return {
      chapterIndex: entry.index,
      ...(title ? { chapterTitle: title } : {}),
      block,
      ...(snippet ? { snippet } : {}),
      paragraph: end === "from" ? guideParagraphsBefore(blocks, block) + 1 : guideParagraphsBefore(blocks, block + 1),
    };
  };
  const part = wholePart(span);
  return {
    from: await position(span.from, "from"),
    to: await position(span.to, "to"),
    ...(part ? { part } : {}),
  };
}

/**
 * The Guide cursor: the furthest block the steps reached, or null before the
 * first step. Going back over a chapter does not move it.
 */
export function guideCursor(spans: readonly (GuideSpan | null)[]): GuidePoint | null {
  let cursor: GuidePoint | null = null;
  for (const span of spans) if (span && (!cursor || compare(span.to, cursor) > 0)) cursor = span.to;
  return cursor;
}

/**
 * The step after the Guide cursor: the rest of the part it is in, else the
 * first part of the next chapter with text. Before the first step, the first
 * part of `startIndex`'s chapter (or the next with text). Null at the end of
 * the Book.
 */
export function nextGuideSpan(toc: readonly BookTocEntry[], cursor: GuidePoint | null, startIndex?: number): GuideSpan | null {
  if (!cursor) {
    const start = startIndex !== undefined ? firstChapterFrom(toc, startIndex) : firstBodyChapter(toc);
    return start ? partSpan(start, 0) : null;
  }
  const block = cursor.block + 1;
  if (block < blockCount(cursor.entry)) {
    return { from: { entry: cursor.entry, block }, to: { entry: cursor.entry, block: partEnd(cursor.entry, partOf(cursor.entry, block)) } };
  }
  const next = firstChapterFrom(toc, cursor.entry.index + 1);
  return next ? partSpan(next, 0) : null;
}

/** The first step of the chapter after the one `span` starts in, skipping the rest of it. */
export function skipChapterSpan(toc: readonly BookTocEntry[], span: GuideSpan): GuideSpan | null {
  return nextGuideSpan(toc, lastPoint(span.from.entry));
}

/**
 * The step from where `span` starts to block `to` (inclusive), or null when
 * `to` comes before that start or is not in the Book. The reader picks `to`;
 * the start stays the step's, so the reading leaves no gaps.
 */
export function guideSpanTo(
  toc: readonly BookTocEntry[],
  span: GuideSpan,
  to: { chapterIndex: number; block: number },
): GuideSpan | null {
  const entry = toc.find((candidate) => candidate.index === to.chapterIndex);
  if (!entry || !Number.isInteger(to.block) || to.block < 0 || to.block >= blockCount(entry)) return null;
  const end = { entry, block: to.block };
  if (compare(span.from, end) > 0) return null;
  return { from: span.from, to: end };
}

/** The shortest snippet the Book pane can find a block by. */
const FINDABLE_SNIPPET_CHARS = 4;

/**
 * The first block at or after `start` with enough text to find on the page
 * (not an image, a blank or a one-character heading), or null when the
 * chapter has none from there.
 */
export function findableGuideBlock(blocks: readonly GuideBlock[], start: number): number | null {
  for (let index = Math.max(0, start); index < blocks.length; index += 1) {
    const block = blocks[index];
    if (!block.kind && [...block.snippet].length >= FINDABLE_SNIPPET_CHARS) return index;
  }
  return null;
}

/** One chapter listed by the "Read to…" picker, with metadata upfront and blocks loaded on demand. */
export interface GuideOutlineChapter {
  chapterIndex: number;
  chapterTitle?: string;
  ancestors?: string[];
  depth?: number;
  firstBlock: number;
  /** Index of the chapter's last block (`blocks - 1`), known from TOC metadata before blocks load. */
  lastBlock: number;
  /** Characters remaining in this chapter from `firstBlock` through `lastBlock`. */
  totalChars: number;
  paragraphsBefore: number;
  /** Blocks from `firstBlock` onward; preloaded for the starting chapter, or loaded lazily on expand. */
  blocks?: GuideBlock[];
}

/**
 * What the "Read to…" picker lists: all remaining chapters with text from the
 * step's start to the end of the Book.
 */
export interface GuideOutline {
  chapters: GuideOutlineChapter[];
  /** Always null now that all remaining chapters are listed upfront. */
  more: null;
}

/** On-demand block details for a single chapter expanded in the "Read to…" picker. */
export interface GuideOutlineChapterBlocks {
  chapterIndex: number;
  firstBlock: number;
  paragraphsBefore: number;
  totalChars: number;
  blocks: GuideBlock[];
}

/** The TOC metadata plan the "Read to…" picker builds its chapter tree from. */
export interface GuideOutlinePlan {
  chapters: Array<{
    chapterIndex: number;
    chapterTitle?: string;
    ancestors: string[];
    depth: number;
    firstBlock: number;
    lastBlock: number;
    totalChars: number;
  }>;
  more: null;
}

/**
 * All remaining chapters with text that the "Read to…" picker lists for `span`,
 * starting at `span.from.block` in the first chapter and continuing to the Book's end.
 */
export function guideOutlinePlan(
  toc: readonly BookTocEntry[],
  span: GuideSpan,
): GuideOutlinePlan {
  const chapters: GuideOutlinePlan["chapters"] = [];
  let entry: BookTocEntry | undefined = span.from.entry;
  let firstBlock = span.from.block;
  while (entry) {
    const title = entry.label.trim();
    chapters.push({
      chapterIndex: entry.index,
      ...(title ? { chapterTitle: title } : {}),
      ancestors: entry.ancestors,
      depth: entry.depth,
      firstBlock,
      lastBlock: blockCount(entry) - 1,
      totalChars: entry.chars,
    });
    entry = firstChapterFrom(toc, entry.index + 1);
    firstBlock = 0;
  }
  return { chapters, more: null };
}

/** The chapters with text from `from` to `to`, each with the blocks covered. */
function spanChapters(toc: readonly BookTocEntry[], { from, to }: GuideSpan): Array<{ entry: BookTocEntry; first: number; last: number }> {
  return toc
    .filter((entry) => entry.index >= from.entry.index && entry.index <= to.entry.index && entry.chars > 0)
    .map((entry) => ({
      entry,
      first: entry.index === from.entry.index ? from.block : 0,
      last: entry.index === to.entry.index ? to.block : blockCount(entry) - 1,
    }));
}

/** The chapters with text a step covers, in order. */
export function stepChapters(toc: readonly BookTocEntry[], span: GuideSpan | null): number[] {
  return span ? spanChapters(toc, span).map(({ entry }) => entry.index) : [];
}

function chapterName(entry: BookTocEntry): string {
  const title = chapterPath(entry);
  return title ? `"${title}" (chapterIndex ${entry.index})` : `untitled TOC entry (chapterIndex ${entry.index})`;
}

function precedingChapter(toc: readonly BookTocEntry[], beforeIndex: number): BookTocEntry | undefined {
  for (let index = toc.length - 1; index >= 0; index -= 1) {
    const entry = toc[index];
    if (entry.index < beforeIndex && entry.chars > 0) return entry;
  }
  return undefined;
}

/** Maximum read_chapter chunks `guide_step` inlines directly to avoid an extra round-trip. */
export const GUIDE_INLINE_MAX_PARTS = 2;

export interface GuideReadRange {
  chapterIndex: number;
  fromBlock: number;
  toBlock: number;
}

/** The block-range chunks covering a step, cut at part boundaries so no read runs past one part. */
export function spanReadRanges(toc: readonly BookTocEntry[], span: GuideSpan): GuideReadRange[] {
  return spanChapters(toc, span).flatMap(({ entry, first, last }) => {
    const reads: GuideReadRange[] = [];
    for (let part = partOf(entry, first); part <= partOf(entry, last); part += 1) {
      const fromBlock = Math.max(first, partStart(entry, part));
      const toBlock = Math.min(last, partEnd(entry, part));
      reads.push({ chapterIndex: entry.index, fromBlock, toBlock });
    }
    return reads;
  });
}

function formatReadRange(range: GuideReadRange): string {
  return `chapterIndex ${range.chapterIndex}, fromBlock ${range.fromBlock}, toBlock ${range.toBlock}`;
}

/** Where a step reads, for the model. */
function spanWhere(span: GuideSpan): string {
  const { from, to } = span;
  if (from.entry.index !== to.entry.index) return `${chapterName(from.entry)} block ${from.block} through ${chapterName(to.entry)} block ${to.block}`;
  const lastBlock = blockCount(from.entry) - 1;
  const blocks = `blocks ${from.block} to ${to.block} of 0 to ${lastBlock}`;
  const part = wholePart(span);
  const wholeLabel = from.entry.depth > 0 ? "the whole section" : "the whole chapter";
  if (!part || part.total === 1) return `${chapterName(from.entry)}, ${part && from.block === 0 ? `${wholeLabel} (${blocks})` : blocks}`;
  return `${chapterName(from.entry)}, part ${part.index + 1} of ${part.total} (${blocks})`;
}

export interface InlinedStepChunk {
  range: GuideReadRange;
  chapterTitle?: string;
  text: string;
}

/** Substantive images inside `span` (deduplicated by `src`, in reading order). */
export async function collectStepImages(
  toc: readonly BookTocEntry[],
  blocksOf: GuideBlocksOf,
  span: GuideSpan,
): Promise<GuideBlockImage[]> {
  const seen = new Set<string>();
  const images: GuideBlockImage[] = [];
  for (const { entry, first, last } of spanChapters(toc, span)) {
    const blocks = await blocksOf(entry.index);
    for (let index = first; index <= Math.min(last, blocks.length - 1); index += 1) {
      for (const image of blocks[index]?.images ?? []) {
        if (seen.has(image.src)) continue;
        seen.add(image.src);
        images.push(image);
      }
    }
  }
  return images;
}

/**
 * What the model receives from `guide_step`. When `inlined` chunks are given,
 * their text is included directly so the model can explain without a separate
 * `read_chapter` round-trip; any remaining chunks beyond the inline cap are
 * listed for follow-up `read_chapter` calls.
 */
export function guideStepContext(
  toc: readonly BookTocEntry[],
  span: GuideSpan,
  inlined?: readonly InlinedStepChunk[],
  images?: readonly GuideBlockImage[],
  vision = false,
): string {
  const where = spanWhere(span);
  const prevEntry = precedingChapter(toc, span.from.entry.index);
  const locationNote = prevEntry
    ? ` (preceded in TOC by ${chapterName(prevEntry)}; chapterIndex is an internal TOC ID, not a chapter number)`
    : " (chapterIndex is an internal TOC ID, not a chapter number)";
  const task = `Guided step: ${where}${locationNote}`;
  const ranges = spanReadRanges(toc, span);
  const figureNote = images && images.length > 0
    ? vision
      ? `\n\nFigures in this step (${images.length}): ${images.map((img) => `${img.src}${img.caption || img.alt ? ` ("${img.caption || img.alt}")` : ""}`).join("; ")}. Call view_image for any figure whose visual details matter to your output, and embed substantive figures inline where you discuss them with ![caption](book-image:SRC).`
      : `\n\nFigures in this step (${images.length}): ${images.map((img) => `${img.src}${img.caption || img.alt ? ` ("${img.caption || img.alt}")` : ""}`).join("; ")}. You cannot inspect images directly; rely on captions and text without guessing visual details, and you may still embed substantive figures inline where relevant with ![caption](book-image:SRC).`
    : "";
  if (!inlined?.length) {
    return `${task}. Blocks are a chapter's paragraphs, numbered from 0. Call read_chapter with each of these in the same turn: ${ranges.map(formatReadRange).join("; ")}. Cover exactly this step.${figureNote}`;
  }
  const remaining = ranges.slice(inlined.length);
  const header = remaining.length
    ? `${task}. The first ${inlined.length} part(s) are below; call read_chapter ONLY for the remaining part(s): ${remaining.map(formatReadRange).join("; ")}. Cover exactly this step.${figureNote}`
    : `${task}. The complete text for this step is below — do NOT call read_chapter for it; write the guided step directly. Cover exactly this step.${figureNote}`;
  const body = inlined.map(({ range, chapterTitle, text }) => {
    const fallbackEntry = toc.find((entry) => entry.index === range.chapterIndex);
    const resolvedTitle = chapterTitle?.trim() || (fallbackEntry ? chapterPath(fallbackEntry) : "");
    const label = resolvedTitle
      ? `"${resolvedTitle}" (chapterIndex ${range.chapterIndex}), blocks ${range.fromBlock}–${range.toBlock}`
      : `chapterIndex ${range.chapterIndex}, blocks ${range.fromBlock}–${range.toBlock}`;
    return `--- ${label} ---\n${text}`;
  }).join("\n\n");
  return `${header}\n\n${body}`;
}

/** A natural section boundary near the default step end (the block right before a heading). */
export interface NearbySectionBreak {
  toBlock: number;
  nextHeading: string;
}

/**
 * Find heading boundaries near `defaultTo` (within the chapter of `blocks`)
 * so Continue can stop cleanly right before a new section without calling
 * `list_guide_blocks`.
 */
export function nearbySectionBreaks(
  blocks: readonly GuideBlock[],
  defaultFrom: number,
  defaultTo: number,
  limit = 6,
): NearbySectionBreak[] {
  const minHeading = Math.max(defaultFrom + 1, defaultTo - 20);
  const maxHeading = Math.min(blocks.length - 1, defaultTo + 25);
  const candidates: NearbySectionBreak[] = [];
  for (let index = minHeading; index <= maxHeading; index += 1) {
    const block = blocks[index];
    if (!block || block.heading <= 0) continue;
    const toBlock = index - 1;
    if (toBlock < defaultFrom) continue;
    candidates.push({ toBlock, nextHeading: block.snippet });
  }
  if (candidates.length <= limit) return candidates;
  return candidates
    .sort((left, right) => Math.abs(left.toBlock - defaultTo) - Math.abs(right.toBlock - defaultTo))
    .slice(0, limit)
    .sort((left, right) => left.toBlock - right.toBlock);
}

/**
 * Where a Guided session stands, sent with every message in it: the furthest
 * block the guide has reached, the step Continue would take by default, and
 * nearby section breaks around that default end.
 */
export function guideReadingState(
  cursor: GuidePoint | null,
  next: GuideSpan | null,
  breaks: readonly NearbySectionBreak[] = [],
): string {
  const reached = cursor
    ? `The guide has reached ${chapterName(cursor.entry)}, block ${cursor.block} of 0 to ${blockCount(cursor.entry) - 1} (the furthest it has been).`
    : "The guide has not started yet.";
  const ahead = next ? `The default next step: ${spanWhere(next)}.` : "The guide has reached the end of the book.";
  const hints = breaks.length
    ? ` Nearby section breaks (pass as toBlock to stop cleanly before a heading): ${breaks.map((item) => `toBlock ${item.toBlock} (before "${item.nextHeading}")`).join("; ")}.`
    : "";
  return `Guided reading state: ${reached} ${ahead}${hints}`;
}

/** What the model's `guide_step` asks for. */
export interface GuideStepRequest {
  /** Start at this chapter's first block (as a TOC pick does); without it, right after the Guide cursor. */
  chapterIndex?: number;
  /** End in this chapter: at `toBlock`, or at its last block. Defaults to the start's chapter. */
  toChapterIndex?: number;
  toBlock?: number;
}

/**
 * The `guide_step` arguments that take `span` from `cursor`: its chapter when
 * it does not start right after the cursor, its end when it is not the
 * default. Null when no call can take it (it starts mid-chapter, away from
 * the cursor).
 */
export function guideStepRequestFor(toc: readonly BookTocEntry[], cursor: GuidePoint | null, span: GuideSpan): GuideStepRequest | null {
  const request: GuideStepRequest = {};
  let start = nextGuideSpan(toc, cursor);
  if (!start || compare(start.from, span.from) !== 0) {
    if (span.from.block !== 0) return null;
    request.chapterIndex = span.from.entry.index;
    start = nextGuideSpan(toc, null, span.from.entry.index);
    if (!start || compare(start.from, span.from) !== 0) return null;
  }
  const defaultEnd = start.to;
  if (compare(defaultEnd, span.to) !== 0) {
    request.toChapterIndex = span.to.entry.index;
    request.toBlock = span.to.block;
  }
  return request;
}

export function guideStepOptionsNote(options?: GuideStepOptions): string {
  if (!options) return "";
  const notes: string[] = [];
  if (options.pace === "compact") {
    notes.push("Explanation pace for this step: compact — stay faithful to every key argument, but tighten phrasing and keep examples brief.");
  } else if (options.pace === "deep") {
    notes.push("Explanation pace for this step: deep — unpack underlying premises, logical transitions, conceptual nuances, and context more thoroughly.");
  }
  const style = options.styleOverride?.trim();
  if (style) {
    notes.push(`Additional style guidance for this step: ${style}`);
  }
  return notes.length ? ` ${notes.join(" ")}` : "";
}

/** Build the user message fed to the ephemeral revision agent for a pinned span. */
export function guideRevisionUserMessage(
  stepContext: string,
  options?: GuideStepOptions,
): string {
  const note = guideStepOptionsNote(options).trim();
  const guidance = note ? `\n\nRevision instructions:\n${note}` : "";
  return `Rewrite this exact guided step in full.${guidance}\n\n<step_source>\n${stepContext}\n</step_source>`;
}

/**
 * What the reader asked for with a message: Continue (no step), leaving the
 * step's end to the model, or a step they picked, plus optional per-step pace/style overrides.
 * Null when the picked step cannot be taken from the cursor.
 */
export function guideRequestContext(
  toc: readonly BookTocEntry[],
  cursor: GuidePoint | null,
  picked?: GuideSpan,
  options?: GuideStepOptions,
): string | null {
  const suffix = guideStepOptionsNote(options);
  if (!picked) {
    return `The reader pressed Continue: take the next guided step with guide_step, WITHOUT chapterIndex (passing chapterIndex restarts a chapter from block 0). Leave the end out for the default step, or pass only toBlock (or toChapterIndex) to end it at a natural break near the default end (such as the end of a section), then present it in the guided style.${suffix}`;
  }
  const request = guideStepRequestFor(toc, cursor, picked);
  if (!request) return null;
  return `The reader picked the next guided step: ${spanWhere(picked)}. Take it with guide_step ${JSON.stringify(request)}, then present it in the guided style.${suffix}`;
}

export interface RequestedGuideSpanOptions {
  /** Continue turns always start right after `cursor`, ignoring any `chapterIndex` the model echoes. */
  continueFromCursor?: boolean;
}

/**
 * The guided step the model asked for, built as the reader's own picks build
 * it: start right after the Guide cursor or at a chapter's start, end at a
 * block or a chapter's end, or take the default step. An error the model can
 * act on otherwise.
 */
export function requestedGuideSpan(
  toc: readonly BookTocEntry[],
  cursor: GuidePoint | null,
  request: GuideStepRequest,
  options?: RequestedGuideSpanOptions,
): { span: GuideSpan } | { error: string } {
  const chapter = (index: number) => toc.find((entry) => entry.index === index);
  const startChapterIndex = options?.continueFromCursor ? undefined : request.chapterIndex;
  if (startChapterIndex !== undefined && !chapter(startChapterIndex)) return { error: `No chapter with chapterIndex ${startChapterIndex}` };
  const start = startChapterIndex !== undefined ? nextGuideSpan(toc, null, startChapterIndex) : nextGuideSpan(toc, cursor);
  if (!start) return { error: startChapterIndex !== undefined ? `No text from chapterIndex ${startChapterIndex} to the end of the book` : "The guide has reached the end of the book" };
  if (request.toBlock === undefined && request.toChapterIndex === undefined) return { span: start };
  const end = chapter(request.toChapterIndex ?? start.from.entry.index);
  if (!end) return { error: `No chapter with chapterIndex ${request.toChapterIndex}` };
  const toBlock = request.toBlock ?? blockCount(end) - 1;
  if (!Number.isInteger(toBlock) || toBlock < 0 || toBlock >= blockCount(end)) return { error: `chapterIndex ${end.index} has blocks 0 to ${blockCount(end) - 1}; toBlock ${toBlock} is not one of them` };
  const span = guideSpanTo(toc, start, { chapterIndex: end.index, block: toBlock });
  return span
    ? { span }
    : { error: `The step would start at chapterIndex ${start.from.entry.index}, block ${start.from.block}, after the end you asked for (chapterIndex ${end.index}, block ${toBlock}). A step starts right after the guide or at a chapter's first block, never mid-chapter.` };
}

/** How far the guide has got through one chapter, for the TOC. */
export interface GuideChapterProgress {
  /** Authoritative `BookTocEntry.index` that this TOC href resolved to. */
  chapterIndex?: number;
  /** Blocks covered by guided steps. */
  coveredBlocks: number;
  totalBlocks: number;
  /** The chapter the Guide cursor is in. */
  current: boolean;
}

/**
 * The blocks covered per chapter by `spans` (oldest first; null for steps
 * that no longer fit the Book), and the chapters in the order the steps
 * finished them, each with the index of the step that did.
 */
function chapterCoverage(toc: readonly BookTocEntry[], spans: readonly (GuideSpan | null)[]) {
  const chapters = new Map<number, { blocks: Set<number> }>();
  const finished: Array<{ index: number; step: number }> = [];
  spans.forEach((span, stepIndex) => {
    if (!span) return;
    for (const { entry, first, last } of spanChapters(toc, span)) {
      const chapter = chapters.get(entry.index) ?? { blocks: new Set<number>() };
      for (let block = first; block <= last; block += 1) {
        chapter.blocks.add(block);
      }
      chapters.set(entry.index, chapter);
      if (chapter.blocks.size >= blockCount(entry) && !finished.some(({ index }) => index === entry.index)) {
        finished.push({ index: entry.index, step: stepIndex });
      }
    }
  });
  return { chapters, finished };
}

/**
 * The chapters due for one recap: the first chapter the guided steps (oldest
 * first) finished, every block retold, that has no recap yet,
 * together with the other chapters without a recap that the same step
 * finished. Null when none is due.
 */
export function dueRecap(
  toc: readonly BookTocEntry[],
  spans: readonly (GuideSpan | null)[],
  recapped: ReadonlySet<number>,
): number[] | null {
  const due = chapterCoverage(toc, spans).finished.filter(({ index }) => !recapped.has(index));
  if (!due.length) return null;
  return due.filter(({ step }) => step === due[0].step).map(({ index }) => index);
}

/** A recap's chapters as recorded: one, or a range through `throughChapterIndex`. */
export interface RecapChapters {
  chapterIndex: number;
  chapterTitle?: string;
  throughChapterIndex?: number;
  throughChapterTitle?: string;
}

/** The chapters the recorded recaps cover in the open Book. */
export function recappedChapters(toc: readonly BookTocEntry[], recaps: readonly RecapChapters[]): Set<number> {
  const covered = new Set<number>();
  for (const recap of recaps) {
    const from = guideChapterEntry(toc, recap);
    if (!from) continue;
    const to = recap.throughChapterIndex === undefined
      ? from
      : guideChapterEntry(toc, { chapterIndex: recap.throughChapterIndex, chapterTitle: recap.throughChapterTitle }) ?? from;
    covered.add(from.index);
    for (const entry of toc) {
      if (entry.index > from.index && entry.index <= to.index && entry.chars > 0) covered.add(entry.index);
    }
  }
  return covered;
}

/**
 * Guide progress per TOC href, from the guided steps on the active branch
 * (oldest first). Hrefs whose chapter the guide has not reached are absent.
 */
export function guideTocProgress(
  toc: readonly BookTocEntry[],
  spans: readonly (GuideSpan | null)[],
  hrefs: readonly string[],
): Record<string, GuideChapterProgress> {
  const byChapter = chapterCoverage(toc, spans).chapters;
  const currentIndex = guideCursor(spans)?.entry.index;
  const progress: Record<string, GuideChapterProgress> = {};
  for (const href of hrefs) {
    const entry = chapterForHref(toc, href);
    const chapter = entry && byChapter.get(entry.index);
    if (!entry || !chapter) continue;
    progress[href] = {
      chapterIndex: entry.index,
      coveredBlocks: chapter.blocks.size,
      totalBlocks: blockCount(entry),
      current: entry.index === currentIndex,
    };
  }
  return progress;
}

/** What the Book pane marks of one chapter: its read blocks, the Guide cursor's block, and which step last covered each block. */
export interface GuidePageMarkChapter {
  chapterIndex: number;
  /** The chapter's files, without fragments. */
  files: string[];
  read: number[];
  cursor?: number;
  /** Block index -> latest step index (in the `spans` array) that covered it. */
  stepByBlock?: Record<number, number>;
}

/**
 * Per chapter the guided steps (oldest first) reached: the blocks read,
 * the block the Guide cursor is on, and the latest step index that covered each block.
 */
export function guidePageMarkPlan(toc: readonly BookTocEntry[], spans: readonly (GuideSpan | null)[]): GuidePageMarkChapter[] {
  const { chapters } = chapterCoverage(toc, spans);
  const stepByChapter = new Map<number, Record<number, number>>();
  spans.forEach((span, stepIndex) => {
    if (!span) return;
    for (const { entry, first, last } of spanChapters(toc, span)) {
      const map = stepByChapter.get(entry.index) ?? {};
      for (let block = first; block <= last; block += 1) map[block] = stepIndex;
      stepByChapter.set(entry.index, map);
    }
  });
  const cursor = guideCursor(spans);
  return toc.flatMap((entry) => {
    const chapter = chapters.get(entry.index);
    if (!chapter) return [];
    const sorted = (blocks: Iterable<number>) => [...blocks].sort((left, right) => left - right);
    const stepByBlock = stepByChapter.get(entry.index);
    return [{
      chapterIndex: entry.index,
      files: [...new Set(entry.hrefs.map((href) => href.split("#")[0]))],
      read: sorted(chapter.blocks),
      ...(cursor?.entry.index === entry.index ? { cursor: cursor.block } : {}),
      ...(stepByBlock && Object.keys(stepByBlock).length > 0 ? { stepByBlock } : {}),
    }];
  });
}

export interface GuideHistoryHit {
  source: "explanation" | "recap" | "question";
  chapterTitle?: string;
  chapterIndex?: number;
  snippet: string;
}

/**
 * Search earlier guided explanations, chapter recaps, and reader side questions
 * on the active branch (used when earlier turns have slid out of model context).
 */
export function searchGuideHistoryRecords(
  records: ReadonlyArray<{ source: "explanation" | "recap" | "question"; chapterTitle?: string; chapterIndex?: number; text: string }>,
  queries: readonly string[],
  limit = 8,
): GuideHistoryHit[] {
  const clean = [...new Set(queries.map((q) => q.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
  if (!clean.length) return [];
  const hits: GuideHistoryHit[] = [];
  const seen = new Set<string>();
  for (const query of clean) {
    for (const record of records) {
      const lower = record.text.toLowerCase();
      const offset = lower.indexOf(query);
      if (offset < 0) continue;
      const start = Math.max(0, offset - 120);
      const end = Math.min(record.text.length, offset + query.length + 180);
      const prefix = start > 0 ? "…" : "";
      const suffix = end < record.text.length ? "…" : "";
      const snippet = `${prefix}${record.text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
      const dedupeKey = `${record.source}:${record.chapterIndex ?? ""}:${snippet.slice(0, 60)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      hits.push({
        source: record.source,
        ...(record.chapterIndex !== undefined ? { chapterIndex: record.chapterIndex } : {}),
        ...(record.chapterTitle ? { chapterTitle: record.chapterTitle } : {}),
        snippet,
      });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/** Default number of blocks returned per page by `guideBlockPage`. */
export const GUIDE_OUTLINE_BLOCKS = 80;

/** One page of a chapter's blocks for the model's `list_guide_blocks`. */
export interface GuideBlockPage {
  chapterIndex: number;
  chapterTitle?: string;
  totalBlocks: number;
  blocks: Array<{ block: number; paragraph?: number; part: number; chars: number; snippet: string; heading?: number; kind?: "image" | "blank" }>;
  /** Pass as `fromBlock` for the next page; null at the chapter's end. */
  next: number | null;
}

/**
 * Blocks `fromBlock` on of `entry` (at most `size`), numbered as read_chapter
 * and guided steps number them; a paragraph also carries its 1-based number
 * as the reader counts them.
 */
export function guideBlockPage(
  entry: BookTocEntry,
  blocks: readonly GuideBlock[],
  fromBlock = 0,
  size = GUIDE_OUTLINE_BLOCKS,
): GuideBlockPage {
  const start = Math.max(0, Math.floor(fromBlock));
  const end = Math.min(blocks.length, start + size);
  const title = chapterPath(entry);
  let paragraph = guideParagraphsBefore(blocks, start);
  return {
    chapterIndex: entry.index,
    ...(title ? { chapterTitle: title } : {}),
    totalBlocks: blocks.length,
    blocks: blocks.slice(start, end).map((block, offset) => ({
      block: start + offset,
      ...(isGuideParagraph(block) ? { paragraph: (paragraph += 1) } : {}),
      part: block.part,
      chars: block.chars,
      snippet: block.snippet,
      ...(block.heading ? { heading: block.heading } : {}),
      ...(block.kind ? { kind: block.kind } : {}),
    })),
    next: end < blocks.length ? end : null,
  };
}
