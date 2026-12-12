/**
 * CFI-safe footnote / endnote section and item tagging for EPUB chapters.
 *
 * Real-world EPUBs encode chapter-end notes as EPUB 3 semantic elements
 * (`epub:type="footnote" | "endnote" | "rearnote" | "footnotes" | "endnotes"`),
 * ARIA doc-footnote / doc-endnotes, classed containers (`.footnotes`, `.endnotes`,
 * `.duokan-footnote-list`, `.jiaozhu`, `.zhushi`, ...), or unclassed paragraphs
 * targeted by in-chapter `noteref` links (`#fn1`, `#note-1`).
 *
 * This pass adds only `data-litera-note` and `data-litera-note-first` attributes —
 * never inserting, removing, or moving DOM nodes — so EPUB CFIs, XPointers,
 * highlights, and guide marks stay intact.
 */

import { FIGURE_ATTR } from "./reader-figures";

export const NOTE_ATTR = "data-litera-note";
export const NOTE_FIRST_ATTR = "data-litera-note-first";

export type NoteRole = "section" | "item";

const EPUB_NS = "http://www.idpf.org/2007/ops";

const SECTION_TAGS = new Set(["section", "div", "ol", "ul", "aside", "dl", "footer"]);
const ITEM_TAGS = new Set(["aside", "li", "p", "div", "dd"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const SECTION_EPUB_TYPES = new Set(["footnotes", "endnotes", "rearnotes", "notes"]);
const ITEM_EPUB_TYPES = new Set(["footnote", "endnote", "rearnote", "note"]);
const EXCLUDED_EPUB_TYPES = new Set(["noteref", "backlink", "toc", "landmarks", "pagebreak", "loi", "lot"]);

const SECTION_ROLES = new Set(["doc-endnotes", "doc-footnotes"]);
const ITEM_ROLES = new Set(["doc-footnote", "doc-endnote", "doc-rearnote"]);
const EXCLUDED_ROLES = new Set(["doc-noteref", "doc-backlink", "doc-toc", "doc-pagebreak", "navigation"]);

/** Class tokens identifying a footnote/endnote list or section container. */
const NOTE_SECTION_CLASS_RE =
  /^(?:footnotes?|endnotes?|rearnotes?|chapter[-_]?notes?|section[-_]?notes?|notes[-_]?(?:section|list|block|area|group|wrap|wrapper|container|div)|(?:foot|end|rear)note[-_]?(?:list|section|block|area|group|wrap|wrapper|container|div)|duokan[-_]footnote[-_]?(?:list|content|wrap)|(?:jiao|wei|fu|zhang)[-_]?zhu[-_]?(?:list|section|qu|block|wrap)?|zhu[-_]?shi[-_]?(?:list|section|qu|block|wrap)?)$/i;

/** Class tokens identifying an individual footnote/endnote entry. */
const NOTE_ITEM_CLASS_RE =
  /^(?:footnote(?:[-_]?(?:item|body|text|para|p|entry|content|line))?\d*|endnote(?:[-_]?(?:item|body|text|para|p|entry|content|line))?\d*|rearnote(?:[-_]?(?:item|body|text|para|p|entry|content|line))?\d*|duokan[-_]footnote(?:[-_]?(?:item|text|body))?\d*|note[-_](?:item|body|text|entry)\d*|fn[-_]?(?:item|body|text)\d*|(?:jiao|wei|fu)[-_]?zhu(?:[-_]?(?:item|text|body|p))?\d*|zhu[-_]?shi[-_]?(?:item|text|body|p)\d*|zhu\d+)$/i;

/** Class tokens that disqualify a container from being a footnote (e.g. callout boxes, inline refs). */
const DISQUALIFYING_NOTE_CLASS_RE =
  /^(?:noteref|note[-_]?ref|footnote[-_]?ref|endnote[-_]?ref|fn[-_]?ref|note[-_]?(?:box|card|callout|tip|block)|sidebar(?:[-_][a-z0-9]+)*|callout(?:[-_][a-z0-9]+)*|box(?:[-_][a-z0-9]+)*)$/i;

function tagOf(el: Element): string {
  return (el.localName || el.tagName || "").toLowerCase();
}

function classTokens(el: Element): string[] {
  const raw = el.getAttribute?.("class") ?? "";
  return raw.trim().split(/\s+/).filter(Boolean);
}

function normalizedText(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

function epubTypesOf(el: Element): string[] {
  const raw = [
    el.getAttribute?.("epub:type") ?? "",
    el.getAttributeNS?.(EPUB_NS, "type") ?? "",
  ]
    .join(" ")
    .trim()
    .toLowerCase();
  return raw ? raw.split(/\s+/) : [];
}

function roleOf(el: Element): string {
  return (el.getAttribute?.("role") ?? "").trim().toLowerCase();
}

function isExcludedElement(el: Element): boolean {
  if (el.hasAttribute(FIGURE_ATTR)) return true;
  if (el.closest?.("nav")) return true;
  const role = roleOf(el);
  if (role && EXCLUDED_ROLES.has(role)) return true;
  for (const token of epubTypesOf(el)) {
    if (EXCLUDED_EPUB_TYPES.has(token)) return true;
  }
  for (const token of classTokens(el)) {
    if (DISQUALIFYING_NOTE_CLASS_RE.test(token)) return true;
  }
  return false;
}

function hasSemanticSection(el: Element): boolean {
  const role = roleOf(el);
  if (role && SECTION_ROLES.has(role)) return true;
  for (const token of epubTypesOf(el)) {
    if (SECTION_EPUB_TYPES.has(token)) return true;
  }
  return false;
}

function hasSemanticItem(el: Element): boolean {
  const role = roleOf(el);
  if (role && ITEM_ROLES.has(role)) return true;
  for (const token of epubTypesOf(el)) {
    if (ITEM_EPUB_TYPES.has(token)) return true;
  }
  return false;
}

function matchesSectionClass(el: Element): boolean {
  const tag = tagOf(el);
  // Single-paragraph `<p class="footnote">` is an item, not a section container.
  if (tag === "p" || tag === "li" || tag === "dd") return false;
  for (const token of classTokens(el)) {
    if (NOTE_SECTION_CLASS_RE.test(token)) {
      // Singular `.footnote` / `.endnote` / `.rearnote` on a container with only text/1 para is an item;
      // treat as section only when it is plural/explicit container or holds multiple note entries.
      if (/^(?:footnote|endnote|rearnote)$/i.test(token)) {
        const blockChildren = Array.from(el.children).filter((c) => {
          const t = tagOf(c);
          return t === "p" || t === "li" || t === "aside" || t === "div" || t === "ol" || t === "ul";
        });
        if (blockChildren.length <= 1 && !el.querySelector("ol, ul")) {
          return false;
        }
      }
      return true;
    }
  }
  return false;
}

function matchesItemClass(el: Element): boolean {
  for (const token of classTokens(el)) {
    if (NOTE_ITEM_CLASS_RE.test(token)) return true;
  }
  return false;
}

function isChapterWrapper(el: Element, body: Element, bodyTextLen: number): boolean {
  if (el === body) return true;
  if (bodyTextLen <= 0) return false;
  const elLen = normalizedText(el).length;
  const ratio = elLen / bodyTextLen;
  if (ratio >= 0.85 && el.querySelector("h1")) return true;
  return false;
}

/**
 * Collect fragment IDs referenced by in-chapter footnote reference links
 * (`epub:type="noteref"`, `sup > a[href^="#"]`, `a[href^="#"] > sup`).
 */
function collectInDocNoterefTargetIds(body: Element): Set<string> {
  const ids = new Set<string>();
  const links = Array.from(body.querySelectorAll("a[href]"));
  for (const link of links) {
    if (link.closest?.("nav")) continue;
    const href = (link.getAttribute("href") ?? "").trim();
    if (!href.startsWith("#") || href.length <= 1) continue;

    const isSemanticRef =
      epubTypesOf(link).includes("noteref") || roleOf(link) === "doc-noteref";
    const parentTag = link.parentElement ? tagOf(link.parentElement) : "";
    const hasSupChild = Array.from(link.children).some((c) => tagOf(c) === "sup");
    if (!isSemanticRef && parentTag !== "sup" && !hasSupChild) continue;

    let rawId = href.slice(1);
    try {
      rawId = decodeURIComponent(rawId);
    } catch {
      // Keep raw fragment if percent-decoding fails.
    }
    if (rawId) ids.add(rawId);
  }
  return ids;
}

/**
 * Resolve a target element referenced by an in-doc `noteref` fragment ID to its
 * containing block-level footnote item (`aside`, `li`, `p`, `dd`, or small `div`).
 */
function resolveNoterefTargetItem(target: Element, body: Element): Element | null {
  if (!body.contains(target) || target === body) return null;
  if (target.closest?.("nav")) return null;

  let candidate: Element | null = target;
  if (!ITEM_TAGS.has(tagOf(candidate))) {
    // Common EPUB pattern: `<p><a id="note-1"></a><sup>①</sup> ...</p>`
    const parent = candidate.parentElement;
    if (parent && parent !== body && ITEM_TAGS.has(tagOf(parent))) {
      candidate = parent;
    } else {
      return null;
    }
  }

  if (HEADING_TAGS.has(tagOf(candidate))) return null;
  if (isExcludedElement(candidate)) return null;

  // Guard against a link targeting a large chapter/section wrapper `<div>`.
  if (tagOf(candidate) === "div") {
    if (candidate.querySelector("h1, h2, h3")) return null;
    const paragraphs = candidate.querySelectorAll("p, li, aside");
    if (paragraphs.length > 4) return null;
  }

  return normalizedText(candidate).length > 0 ? candidate : null;
}

function previousMeaningfulSibling(el: Element): Element | null {
  let prev = el.previousElementSibling;
  while (prev) {
    const tag = tagOf(prev);
    if (tag === "br") {
      prev = prev.previousElementSibling;
      continue;
    }
    if (tag === "hr" || normalizedText(prev).length > 0 || prev.querySelector?.("img, svg, table")) {
      return prev;
    }
    prev = prev.previousElementSibling;
  }
  return null;
}

/**
 * Tag chapter-end footnote / endnote sections and items without modifying DOM
 * structure. Run after `markReaderFigures` and before `markReaderBoxes`.
 */
export function markReaderFootnotes(doc: Document): void {
  const body = doc.body;
  if (!body) return;

  for (const existing of Array.from(body.querySelectorAll(`[${NOTE_ATTR}], [${NOTE_FIRST_ATTR}]`))) {
    existing.removeAttribute(NOTE_ATTR);
    existing.removeAttribute(NOTE_FIRST_ATTR);
  }

  const bodyTextLen = normalizedText(body).length;

  // Pass 1: Tag footnote/endnote section containers.
  const sectionCandidates = Array.from(body.querySelectorAll("section, div, ol, ul, aside, dl, footer"));
  for (const el of sectionCandidates) {
    if (!SECTION_TAGS.has(tagOf(el))) continue;
    if (isExcludedElement(el)) continue;
    if (el.closest?.(`[${NOTE_ATTR}="section"]`)) continue;
    if (!normalizedText(el)) continue;

    const semantic = hasSemanticSection(el);
    if (semantic) {
      el.setAttribute(NOTE_ATTR, "section");
      continue;
    }

    if (matchesSectionClass(el) && !isChapterWrapper(el, body, bodyTextLen)) {
      el.setAttribute(NOTE_ATTR, "section");
    }
  }

  // Pass 2: Tag individual footnote/endnote items (semantic or classed).
  const itemCandidates = Array.from(body.querySelectorAll("aside, li, p, div, dd"));
  for (const el of itemCandidates) {
    if (!ITEM_TAGS.has(tagOf(el))) continue;
    if (el.hasAttribute(NOTE_ATTR)) continue;
    if (el.closest?.(`[${NOTE_ATTR}="item"]`)) continue;
    if (isExcludedElement(el)) continue;
    if (!normalizedText(el)) continue;

    if (hasSemanticItem(el)) {
      el.setAttribute(NOTE_ATTR, "item");
      continue;
    }

    if (matchesItemClass(el) && !isChapterWrapper(el, body, bodyTextLen)) {
      // Avoid double-tagging a div that wraps a note section.
      if (tagOf(el) === "div" && el.querySelector(`[${NOTE_ATTR}="section"]`)) continue;
      el.setAttribute(NOTE_ATTR, "item");
    }
  }

  // Pass 3: Tag unclassed footnote items targeted by in-chapter `noteref` links.
  const targetIds = collectInDocNoterefTargetIds(body);
  for (const id of targetIds) {
    const target = doc.getElementById?.(id);
    if (!target) continue;
    const item = resolveNoterefTargetItem(target, body);
    if (!item) continue;
    if (item.hasAttribute(NOTE_ATTR)) continue;
    if (item.closest?.(`[${NOTE_ATTR}="item"]`)) continue;
    item.setAttribute(NOTE_ATTR, "item");
  }

  // Pass 4: Mark the first item in an ungrouped run of footnote items so CSS
  // can draw a subtle separating hairline above the chapter-end notes block.
  const ungroupedItems = Array.from(body.querySelectorAll(`[${NOTE_ATTR}="item"]`));
  for (const item of ungroupedItems) {
    if (item.closest?.(`[${NOTE_ATTR}="section"]`)) continue;
    const prev = previousMeaningfulSibling(item);
    if (!prev) continue;
    const prevTag = tagOf(prev);
    // Skip if already preceded by another note item, a horizontal rule, or a notes heading.
    if (prev.getAttribute(NOTE_ATTR) === "item" || prev.getAttribute(NOTE_ATTR) === "section") continue;
    if (prevTag === "hr" || HEADING_TAGS.has(prevTag)) continue;
    item.setAttribute(NOTE_FIRST_ATTR, "true");
  }
}
