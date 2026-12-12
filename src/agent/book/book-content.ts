import type { ModelImage } from "./model-image";

export type { ModelImage };
export const CHAPTER_PART_CHARS = 12_000;
export interface BookMetadata { title: string; author: string; language: string; totalChapters: number }
/**
 * `parts`: how many read_chapter windows the chapter splits into. `blocks`:
 * how many blocks (Markdown paragraphs) it has; `partStarts`: the first block
 * of each part.
 */
export interface BookTocEntry { index: number; label: string; ancestors: string[]; depth: number; hrefs: string[]; chars: number; parts: number; blocks: number; partStarts: number[] }
/** An image embedded in a chapter block. */
export interface GuideBlockImage {
  src: string;
  alt: string;
  caption?: string;
}

/** Raw original image bytes read from the EPUB archive for crisp UI display. */
export interface RawBookImage {
  src: string;
  mediaType: string;
  bytes: Uint8Array;
}

/**
 * One block of a chapter. `snippet`: its opening plain text, whitespace
 * collapsed (an image block: its alt text); `heading`: the heading level, 0
 * for none; `part`: the read_chapter part holding it; `kind`: an image-only
 * or blank block, absent for text.
 */
export interface GuideBlock { snippet: string; chars: number; heading: number; part: number; kind?: "image" | "blank"; images?: GuideBlockImage[] }

/** Whether a block is a paragraph as the reader counts them: text, not a heading, image or blank. */
export function isGuideParagraph(block: GuideBlock): boolean {
  return block.heading === 0 && !block.kind;
}

/** How many of a chapter's `blocks` before block `end` are paragraphs (see `isGuideParagraph`). */
export function guideParagraphsBefore(blocks: readonly GuideBlock[], end: number): number {
  let count = 0;
  for (let index = 0; index < Math.min(end, blocks.length); index += 1) if (isGuideParagraph(blocks[index])) count += 1;
  return count;
}
/**
 * What helps find the block a selection ends in: the page's paragraph around
 * its end, and the step's first block (of several matches in its chapter,
 * the first at or after it wins).
 */
export interface GuideSelectionHints { paragraph?: string; after?: { chapterIndex: number; block: number } }
/** What read_chapter returns: a part, or the blocks `fromBlock` to `toBlock` of it. */
export interface ChapterRead { chapterIndex: number; chapterNumber: number; chapterTitle?: string; part: number; totalParts: number; fromBlock: number; toBlock: number; totalBlocks: number; text: string }
export interface SearchHit { chapterIndex: number; chapterTitle?: string; part: number; match: "exact" | "partial"; snippet: string }
/**
 * Where a quoted passage sits in the Book. `verified`: found in the cited
 * chapter; `relocated`: found in another chapter (`chapterIndex` is the real
 * one); `unverified`: not found anywhere. `passage` is the plain-text
 * paragraph containing the match, `[matchStart, matchEnd)` the quote within it.
 */
export interface QuoteLocation {
  status: "verified" | "relocated" | "unverified";
  chapterIndex: number;
  chapterTitle?: string;
  href?: string;
  passage?: string;
  matchStart?: number;
  matchEnd?: number;
}
export const BOOK_SNAPSHOT_MAX_TOC_ENTRIES = 200;
export const BOOK_SNAPSHOT_MAX_TOC_CHARS = 4_000;
export interface BookContentPort {
  open(bookId: string, bytes: ArrayBuffer): Promise<void>;
  metadata(): Promise<BookMetadata>;
  toc(): Promise<BookTocEntry[]>;
  /** A part, or with `range` the blocks `fromBlock` to `toBlock` (inclusive, cut at the end of the part they start in). */
  readChapter(chapterIndex: number, part?: number, range?: { fromBlock: number; toBlock: number }): Promise<ChapterRead>;
  guideBlocks(chapterIndex: number): Promise<GuideBlock[]>;
  /** The block a reader's selection ends in, looking in `chapterIndex` first; null when not found. */
  locateGuideBlock(chapterIndex: number, selection: string, hints?: GuideSelectionHints): Promise<{ chapterIndex: number; block: number } | null>;
  search(queries: string[]): Promise<SearchHit[]>;
  locateQuote(chapterIndex: number, quote: string): Promise<QuoteLocation>;
  /** A packaged image by its read_chapter placeholder `src`, fitted for vision models. */
  readImage(src: string): Promise<ModelImage>;
  /** Full-resolution original bytes for a packaged image, for UI display. */
  readRawImage?(src: string): Promise<RawBookImage>;
  close(): void;
}

function canonicalHref(href: string): string {
  let value = href.split("#")[0] ?? "";
  try { value = decodeURI(value); } catch { /* Compare malformed legacy hrefs raw. */ }
  return value.replace(/\\/g, "/").replace(/^(?:\.\.\/)+/, "").replace(/^\/+/, "");
}

export function hrefMatches(leftHref: string, rightHref: string): boolean {
  const left = canonicalHref(leftHref);
  const right = canonicalHref(rightHref);
  if (!left || !right) return false;
  return left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`);
}

export function chapterPath(entry: Pick<BookTocEntry, "ancestors" | "label">): string {
  return [...entry.ancestors, entry.label].map((part) => part.trim()).filter(Boolean).join(" › ");
}

function canonicalFragment(href: string): string {
  const hashIndex = href.indexOf("#");
  if (hashIndex < 0) return "";
  const raw = href.slice(hashIndex + 1);
  try { return decodeURI(raw); } catch { return raw; }
}

function sameFragmentHref(left: string, right: string): boolean {
  return hrefMatches(left, right) && canonicalFragment(left) === canonicalFragment(right);
}

/** The TOC entry an href points into, preferring an exact fragment match. */
export function chapterForHref(toc: readonly BookTocEntry[], href: string | undefined): BookTocEntry | undefined {
  if (!href) return undefined;
  const exact = toc.find((entry) => entry.hrefs.some((candidate) => sameFragmentHref(candidate, href)));
  return exact ?? toc.find((entry) => entry.hrefs.some((candidate) => hrefMatches(candidate, href)));
}

export function chapterAside(toc: readonly BookTocEntry[], href: string | undefined): string | undefined {
  const chapter = chapterForHref(toc, href);
  if (!chapter) return undefined;
  const title = chapterPath(chapter);
  return title
    ? `Current chapter: ${title} (chapterIndex ${chapter.index})`
    : `Current chapterIndex: ${chapter.index}`;
}

export function formatBookSnapshot(metadata: BookMetadata, toc: readonly BookTocEntry[]): string {
  const lines: string[] = [];
  let chars = 0;
  let entriesShown = 0;
  let activePath: string[] = [];
  for (const entry of toc) {
    if (entriesShown >= BOOK_SNAPSHOT_MAX_TOC_ENTRIES) break;
    const ancestors = entry.ancestors.map((item) => item.trim()).filter(Boolean);
    const label = entry.label.trim();
    const parts = entry.parts > 1 ? ` (${entry.parts} parts)` : "";
    const pending: string[] = [];
    let common = 0;
    while (common < activePath.length && common < ancestors.length && activePath[common] === ancestors[common]) {
      common += 1;
    }
    const baseDepth = Math.max(0, entry.depth - ancestors.length);
    for (let index = common; index < ancestors.length; index += 1) {
      pending.push(`${"  ".repeat(baseDepth + index)}${ancestors[index]}`);
    }
    const title = label ? ` ${label}` : "";
    pending.push(`${"  ".repeat(entry.depth)}[chapterIndex ${entry.index}]${title}${parts}`);
    const addedChars = pending.reduce((sum, line) => sum + line.length, 0) + (chars === 0 ? pending.length - 1 : pending.length);
    if (chars + addedChars > BOOK_SNAPSHOT_MAX_TOC_CHARS) break;
    lines.push(...pending);
    chars += addedChars;
    entriesShown += 1;
    activePath = label ? [...ancestors, label] : ancestors;
  }
  const parts = [
    "Book snapshot (already provided; do not call get_book_metadata or get_toc unless the TOC is truncated):",
    `Title: ${metadata.title}`,
    `Author: ${metadata.author}`,
    `Language: ${metadata.language}`,
    `Total TOC entries: ${metadata.totalChapters}`,
    "Note: chapterIndex is a 0-based internal TOC entry ID (front matter, part dividers, and subsections each occupy their own chapterIndex), NOT the book's chapter number.",
    "",
    `Table of Contents (${entriesShown} of ${toc.length} entries):`,
  ];
  if (lines.length) parts.push(lines.join("\n"));
  if (entriesShown < toc.length) parts.push("[TOC truncated. Call get_toc for the full list.]");
  return parts.join("\n");
}

type Request = { id: string; method: "open" | "metadata" | "toc" | "readChapter" | "guideBlocks" | "locateGuideBlock" | "search" | "locateQuote" | "readImage" | "readRawImage"; args: unknown[] };
type Response = { id: string; result?: unknown; error?: string };

export class BookWorkerClient implements BookContentPort {
  private worker: Worker | null = null;
  private pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  private generation = 0;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const generation = ++this.generation;
    const worker = new Worker(new URL("./epub.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<Response>) => {
      if (generation !== this.generation) return;
      const pending = this.pending.get(event.data.id);
      if (!pending) return;
      this.pending.delete(event.data.id);
      event.data.error ? pending.reject(new Error(event.data.error)) : pending.resolve(event.data.result);
    };
    worker.onerror = () => {
      if (generation !== this.generation) return;
      this.generation += 1;
      worker.terminate();
      this.worker = null;
      this.failAll("电子书内容工作线程失败");
    };
    this.worker = worker;
    return worker;
  }

  private call<T>(method: Request["method"], args: unknown[], transfer: Transferable[] = []): Promise<T> {
    const id = crypto.randomUUID();
    const worker = this.ensureWorker();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      try {
        worker.postMessage({ id, method, args } satisfies Request, transfer);
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async open(bookId: string, bytes: ArrayBuffer): Promise<void> {
    this.close();
    const copy = bytes.slice(0);
    await this.call("open", [bookId, copy], [copy]);
  }
  metadata(): Promise<BookMetadata> { return this.call("metadata", []); }
  toc(): Promise<BookTocEntry[]> { return this.call("toc", []); }
  readChapter(chapterIndex: number, part = 0, range?: { fromBlock: number; toBlock: number }): Promise<ChapterRead> { return this.call("readChapter", range ? [chapterIndex, part, range] : [chapterIndex, part]); }
  guideBlocks(chapterIndex: number): Promise<GuideBlock[]> { return this.call("guideBlocks", [chapterIndex]); }
  locateGuideBlock(chapterIndex: number, selection: string, hints?: GuideSelectionHints): Promise<{ chapterIndex: number; block: number } | null> { return this.call("locateGuideBlock", [chapterIndex, selection, hints ?? {}]); }
  search(queries: string[]): Promise<SearchHit[]> { return this.call("search", [queries]); }
  locateQuote(chapterIndex: number, quote: string): Promise<QuoteLocation> { return this.call("locateQuote", [chapterIndex, quote]); }
  readImage(src: string): Promise<ModelImage> { return this.call("readImage", [src]); }
  readRawImage(src: string): Promise<RawBookImage> { return this.call("readRawImage", [src]); }
  close(): void { this.generation += 1; this.worker?.terminate(); this.worker = null; this.failAll("电子书上下文已切换"); }
  private failAll(message: string) { for (const pending of this.pending.values()) pending.reject(new Error(message)); this.pending.clear(); }
}
