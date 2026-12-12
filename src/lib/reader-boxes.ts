/**
 * CFI-safe box (sidebar / callout / shaded frame) and alignment tagging for EPUB chapters.
 *
 * Real-world EPUBs encode boxes as semantic `<aside>`, `epub:type="sidebar"`,
 * classed containers (`.box`, `.callout`, `.zhuanlan`, `.kuang`, ...), or
 * unnamed InDesign/Calibre `<div>`s with explicit borders or shaded backgrounds.
 * This pass adds only `data-litera-box` and `data-litera-align` attributes —
 * never inserting, removing, or moving DOM nodes — so EPUB CFIs, XPointers,
 * highlights, and guide marks stay intact.
 */

import { FIGURE_ATTR } from "./reader-figures";
import { NOTE_ATTR } from "./reader-footnotes";

export const BOX_ATTR = "data-litera-box";
export const ALIGN_ATTR = "data-litera-align";

export type BoxRole = "block" | "title";
export type AlignRole = "center" | "right";

const EPUB_NS = "http://www.idpf.org/2007/ops";
const CONTAINER_TAGS = new Set(["div", "section", "aside", "article"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const TITLE_CANDIDATE_TAGS = new Set(["p", "div", "header", "h1", "h2", "h3", "h4", "h5", "h6"]);
const MAX_CLASSED_TITLE_CHARS = 160;
const MAX_STRONG_TITLE_CHARS = 80;

const EXCLUDED_EPUB_TYPES = new Set([
  "footnote",
  "endnote",
  "rearnote",
  "note",
  "noteref",
  "backlink",
  "pagebreak",
  "toc",
  "landmarks",
  "loi",
  "lot",
]);

const POSITIVE_EPUB_TYPES = new Set([
  "sidebar",
  "tip",
  "notice",
  "warning",
  "case-study",
  "example",
]);

const EXCLUDED_ROLES = new Set([
  "doc-footnote",
  "doc-endnote",
  "doc-rearnote",
  "doc-noteref",
  "doc-backlink",
  "doc-pagebreak",
  "doc-toc",
  "navigation",
]);

const POSITIVE_ROLES = new Set(["complementary", "note"]);

/**
 * Class tokens that explicitly disqualify an element from being a box container:
 * figure wrappers, footnotes, document chrome, and box sub-parts.
 */
const DISQUALIFYING_CLASS_TOKEN_RE =
  /^(?:duokan-image(?:-[a-z0-9]+)*|(?:fig|figure|img|image|pic|picture|photo|illust|media|tu|cover|page|book|chapter|toc|nav|header|footer)[-_]?box\d*|footnote|endnote|rearnote|(?:box|sidebar|sidebox|callout|admonition|kuang|zhuanlan)[-_]?(?:title|head|header|heading|caption|label|name|tit|biaoti|body|content|inner|footer|text|para|p|list|img|image)(?:[-_][a-z0-9]+)*)$/i;

/** CSS/layout utility tokens that contain "box" but are neither box containers nor disqualifiers. */
const UTILITY_CLASS_TOKEN_RE =
  /^(?:(?:border|content|padding|flex|grid|check|search|combo|list)[-_]?box|flexbox|checkbox|searchbox|combobox|listbox|box[-_](?:sizing|shadow))$/i;

/** Class tokens that identify a sidebar, callout, tip, or framed box container. */
const BOX_CONTAINER_TOKEN_RE =
  /^(?:box\d*|boxed|textbox|text[-_]box\d*|sidebar(?:[-_][a-z0-9]+)*|side[-_]bar(?:[-_][a-z0-9]+)*|sidebox(?:[-_][a-z0-9]+)*|side[-_]box(?:[-_][a-z0-9]+)*|callout(?:[-_][a-z0-9]+)*|call[-_]out(?:[-_][a-z0-9]+)*|admonition(?:[-_][a-z0-9]+)*|(?:info|tip|note|notice|warn|warning|caution|alert|danger|important|example|case|study|summary|takeaway|key|highlight|shaded|framed|frame|feature|fact|focus|review|exercise|activity|practice|reading|extend|extended|extra|digression|excerpt|bio|profile|glossary|definition|theorem|proof|lemma|remark|hint|faq|qa|myth|checklist)[-_]?box\d*|box[-_][a-z0-9]+(?:[-_][a-z0-9]+)*|(?:tip|note|info|warning|caution|example|callout|shaded|framed)[-_]block\d*|case[-_]study\d*|kuang(?:[-_][a-z0-9]+)*|kuang[-_]?wen\d*|wenbenkuang\d*|zhuan[-_]?lan(?:[-_][a-z0-9]+)*|xiaotieshi(?:[-_][a-z0-9]+)*|tishi[-_]?kuang\d*|beizhu[-_]?kuang\d*|yanshen[-_]?yuedu\d*|duokan[-_]box(?:[-_][a-z0-9]+)*|fangkuang\d*|border[-_]?kuang\d*|beijing[-_]?kuang\d*)$/i;

/** Classes that explicitly identify a box title / header inside a box. */
const BOX_TITLE_CLASS_RE =
  /(?:^|[-_\s])(?:(?:box|sidebar|sidebox|callout|admonition|kuang|zhuanlan)[-_]?(?:title|head|header|heading|caption|label|name|tit|biaoti)|title|heading|biaoti|bt|caption)(?=$|[-_\s\d])/i;

function tagOf(el: Element): string {
  return (el.localName || el.tagName || "").toLowerCase();
}

function classText(el: Element): string {
  return el.getAttribute?.("class") ?? "";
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

function isExcludedSemantic(el: Element): boolean {
  const role = roleOf(el);
  if (role && EXCLUDED_ROLES.has(role)) return true;
  for (const token of epubTypesOf(el)) {
    if (EXCLUDED_EPUB_TYPES.has(token)) return true;
  }
  return false;
}

function hasPositiveSemantic(el: Element): boolean {
  if (isExcludedSemantic(el)) return false;
  if (tagOf(el) === "aside") return true;
  for (const token of epubTypesOf(el)) {
    if (POSITIVE_EPUB_TYPES.has(token)) return true;
  }
  const role = roleOf(el);
  return Boolean(role && POSITIVE_ROLES.has(role));
}

function parsePx(value: string | null | undefined): number {
  if (!value) return 0;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === "0" || trimmed === "none") return 0;
  if (trimmed === "thin") return 1;
  if (trimmed === "medium") return 3;
  if (trimmed === "thick") return 5;
  const match = /^(-?\d+(?:\.\d+)?)(px|pt|em|rem)?$/.exec(trimmed);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = match[2] ?? "px";
  if (unit === "em" || unit === "rem") return num * 16;
  if (unit === "pt") return num * (4 / 3);
  return num;
}

function isNonWhiteVisibleBg(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const val = raw.trim().toLowerCase();
  if (
    !val ||
    val === "transparent" ||
    val === "inherit" ||
    val === "initial" ||
    val === "unset" ||
    val === "none" ||
    val === "white" ||
    val === "#fff" ||
    val === "#ffffff"
  ) {
    return false;
  }
  const rgba = /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/.exec(val);
  if (rgba) {
    const r = Number(rgba[1]);
    const g = Number(rgba[2]);
    const b = Number(rgba[3]);
    let a = 1;
    if (rgba[4] != null) {
      a = rgba[4].endsWith("%") ? Number(rgba[4].slice(0, -1)) / 100 : Number(rgba[4]);
    }
    if (a <= 0.01) return false;
    if (r >= 253 && g >= 253 && b >= 253) return false;
    return true;
  }
  return true;
}

function readStyleProp(
  el: Element,
  computed: CSSStyleDeclaration | null,
  prop: keyof CSSStyleDeclaration,
): string {
  const inline = (el as HTMLElement).style?.[prop];
  if (typeof inline === "string" && inline.trim()) return inline.trim();
  const comp = computed?.[prop];
  return typeof comp === "string" ? comp.trim() : "";
}

function hasVisibleBorderSide(
  el: Element,
  computed: CSSStyleDeclaration | null,
  side: "Top" | "Right" | "Bottom" | "Left",
): { visible: boolean; width: number } {
  const styleProp = `border${side}Style` as keyof CSSStyleDeclaration;
  const widthProp = `border${side}Width` as keyof CSSStyleDeclaration;
  const borderStyle = readStyleProp(el, computed, styleProp).toLowerCase();
  if (!borderStyle || borderStyle === "none" || borderStyle === "hidden") {
    return { visible: false, width: 0 };
  }
  const width = parsePx(readStyleProp(el, computed, widthProp));
  return { visible: width > 0, width };
}

function hasBoxVisualFrame(el: Element, doc: Document): boolean {
  let computed: CSSStyleDeclaration | null = null;
  try {
    computed = doc.defaultView?.getComputedStyle?.(el) ?? null;
  } catch {
    computed = null;
  }

  const top = hasVisibleBorderSide(el, computed, "Top");
  const right = hasVisibleBorderSide(el, computed, "Right");
  const bottom = hasVisibleBorderSide(el, computed, "Bottom");
  const left = hasVisibleBorderSide(el, computed, "Left");

  if (top.visible && right.visible && bottom.visible && left.visible) return true;

  const padTop = parsePx(readStyleProp(el, computed, "paddingTop"));
  const padBottom = parsePx(readStyleProp(el, computed, "paddingBottom"));
  const padLeft = parsePx(readStyleProp(el, computed, "paddingLeft"));
  const padRight = parsePx(readStyleProp(el, computed, "paddingRight"));

  if (left.visible && left.width >= 2 && padLeft > 0) return true;
  if (right.visible && right.width >= 2 && padRight > 0) return true;
  if (top.visible && bottom.visible && (padTop > 0 || padBottom > 0)) return true;

  const bg = readStyleProp(el, computed, "backgroundColor");
  if (isNonWhiteVisibleBg(bg)) return true;

  return false;
}

function isPureTableOrMediaWrapper(el: Element): boolean {
  const children = Array.from(el.children).filter((child) => {
    const tag = tagOf(child);
    if (tag === "br" || tag === "hr") return false;
    return normalizedText(child).length > 0 || Boolean(child.querySelector?.("img, svg, table"));
  });
  if (children.length === 1 && tagOf(children[0]) === "table") {
    // Check if there is any direct non-whitespace text outside the table.
    const ownText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent ?? "")
      .join("")
      .trim();
    if (!ownText) return true;
  }
  return false;
}

function isChapterWrapper(el: Element, body: Element, bodyTextLen: number): boolean {
  if (el === body) return true;
  if (bodyTextLen <= 0) return false;
  const elLen = normalizedText(el).length;
  const ratio = elLen / bodyTextLen;
  if (ratio >= 0.85 && el.querySelector("h1")) return true;
  if (el.parentElement === body && ratio >= 0.92 && elLen > 800) {
    const siblings = Array.from(body.children).filter(
      (c) => normalizedText(c).length > 0 || Boolean(c.querySelector?.("img, svg")),
    );
    if (siblings.length === 1) return true;
  }
  return false;
}

function isStrongOnlyTitle(el: Element): boolean {
  if (tagOf(el) !== "p") return false;
  const text = normalizedText(el);
  if (!text || text.length > MAX_STRONG_TITLE_CHARS) return false;
  // Avoid mistaking a full sentence in bold for a box heading.
  if (/[。！？!?]\s*$/.test(text) && text.length > 24) return false;

  const strongs = Array.from(el.children).filter((c) => {
    const t = tagOf(c);
    return t === "strong" || t === "b";
  });
  if (strongs.length === 0) return false;

  // All non-whitespace text must live inside the strong/b element(s).
  const strongText = strongs.map((s) => normalizedText(s)).join(" ").trim();
  return strongText === text;
}

function tagBoxTitle(box: Element): void {
  const nonEmptyChildren = (container: Element) =>
    Array.from(container.children).filter((child) => {
      const t = tagOf(child);
      if (t === "hr" || t === "br") return false;
      return normalizedText(child).length > 0 || Boolean(child.querySelector?.("img, svg"));
    });

  let children = nonEmptyChildren(box);
  // Unwrap a single inner wrapper div (e.g. `.box > .box-inner`).
  if (children.length === 1 && tagOf(children[0]) === "div") {
    const inner = nonEmptyChildren(children[0]);
    if (inner.length > 0) children = inner;
  }
  if (children.length === 0) return;

  const first = children[0];
  if (first.hasAttribute(FIGURE_ATTR)) return;
  const firstTag = tagOf(first);
  if (!TITLE_CANDIDATE_TAGS.has(firstTag)) return;

  if (HEADING_TAGS.has(firstTag) || firstTag === "header") {
    first.setAttribute(BOX_ATTR, "title");
    return;
  }

  const cls = classText(first);
  const text = normalizedText(first);
  if (cls && BOX_TITLE_CLASS_RE.test(cls) && text.length > 0 && text.length <= MAX_CLASSED_TITLE_CHARS) {
    first.setAttribute(BOX_ATTR, "title");
    return;
  }

  if (children.length >= 2 && isStrongOnlyTitle(first)) {
    first.setAttribute(BOX_ATTR, "title");
  }
}

function classifyBoxClasses(cls: string): { disqualified: boolean; matched: boolean } {
  const tokens = cls.trim().split(/\s+/).filter(Boolean);
  let matched = false;
  for (const token of tokens) {
    if (DISQUALIFYING_CLASS_TOKEN_RE.test(token)) {
      return { disqualified: true, matched: false };
    }
    if (UTILITY_CLASS_TOKEN_RE.test(token)) continue;
    if (BOX_CONTAINER_TOKEN_RE.test(token)) matched = true;
  }
  return { disqualified: false, matched };
}

/**
 * Tag sidebar / callout / framed boxes and their titles in an EPUB chapter
 * document without modifying DOM structure. Run after `markReaderFigures`.
 */
export function markReaderBoxes(doc: Document): void {
  const body = doc.body;
  if (!body) return;

  for (const existing of Array.from(body.querySelectorAll(`[${BOX_ATTR}]`))) {
    existing.removeAttribute(BOX_ATTR);
  }

  const bodyTextLen = normalizedText(body).length;
  const candidates = Array.from(body.querySelectorAll("aside, div, section, article"));

  withLiteraStylesDisabled(doc, () => {
    for (const el of candidates) {
      if (!CONTAINER_TAGS.has(tagOf(el))) continue;
      if (el.hasAttribute(FIGURE_ATTR) || el.hasAttribute(NOTE_ATTR)) continue;
      if (el.closest?.(`[${FIGURE_ATTR}="block"]`)) continue;
      if (el.closest?.(`[${NOTE_ATTR}]`)) continue;
      if (el.closest?.(`[${BOX_ATTR}="block"]`)) continue;
      if (isExcludedSemantic(el)) continue;

      const text = normalizedText(el);
      if (!text) continue;

      const semantic = hasPositiveSemantic(el);
      const { disqualified, matched } = classifyBoxClasses(classText(el));

      let isBox = false;
      if (semantic) {
        isBox = true;
      } else if (!disqualified && matched) {
        if (!isChapterWrapper(el, body, bodyTextLen) && !isPureTableOrMediaWrapper(el)) {
          isBox = true;
        }
      } else if (!disqualified && !isChapterWrapper(el, body, bodyTextLen) && !isPureTableOrMediaWrapper(el)) {
        if (hasBoxVisualFrame(el, doc)) {
          isBox = true;
        }
      }

      if (!isBox) continue;

      el.setAttribute(BOX_ATTR, "block");
      tagBoxTitle(el);
    }
  });
}

function normalizeInlineAlign(value: string | null | undefined): AlignRole | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (v === "center" || v === "-webkit-center" || v === "-moz-center") return "center";
  if (v === "right" || v === "-webkit-right" || v === "-moz-right") return "right";
  return null;
}

/**
 * Temporarily clear Litera's injected `<style>` sheet(s) while reading
 * `getComputedStyle`, because foliate-js applies `setStyles` before emitting
 * `load`. Without this, `overrideLayout` (`text-align: start !important`) or
 * dark-mode overrides would mask the publisher's author styles.
 *
 * Clearing and restoring `textContent` synchronously within the `load` handler
 * keeps the `<style>` node identity intact (CFI-safe, preserves foliate's
 * `#styleMap` reference) and works identically across WebKit, Chromium, and jsdom.
 */
function withLiteraStylesDisabled<T>(doc: Document, fn: () => T): T {
  const saved: Array<{ el: HTMLStyleElement; text: string }> = [];
  const head = doc.head;
  if (head) {
    for (const styleEl of Array.from(head.querySelectorAll("style"))) {
      const text = styleEl.textContent ?? "";
      if (!text.includes("data-litera-")) continue;
      saved.push({ el: styleEl as HTMLStyleElement, text });
      styleEl.textContent = "";
    }
  }
  try {
    return fn();
  } finally {
    for (const entry of saved) {
      entry.el.textContent = entry.text;
    }
  }
}

function resolvedComputedAlign(el: Element, doc: Document): AlignRole | null {
  const getStyle = doc.defaultView?.getComputedStyle;
  if (!getStyle) return null;
  let cur: Element | null = el;
  while (cur && cur !== doc.documentElement) {
    try {
      const computed = getStyle(cur);
      const raw = computed?.textAlign?.trim();
      if (raw) {
        const candidate = normalizeInlineAlign(raw);
        // In RTL documents, `right` is the normal start edge, not a special right-align.
        if (candidate === "center" || (candidate === "right" && computed.direction !== "rtl")) {
          return candidate;
        }
        return null;
      }
    } catch {
      return null;
    }
    cur = cur.parentElement;
  }
  return null;
}

/**
 * Tag paragraphs, headings, and table cells whose author alignment is explicitly
 * centered or right-aligned so Litera's forced `firstLineIndent` never shifts
 * them off-center, and `overrideLayout` preserves intentional epigraphs, dates,
 * signatures, centered chapter titles, and right-aligned numeric columns.
 */
export function markReaderAlignments(doc: Document): void {
  const body = doc.body;
  if (!body) return;

  for (const existing of Array.from(body.querySelectorAll(`[${ALIGN_ATTR}]`))) {
    existing.removeAttribute(ALIGN_ATTR);
  }

  const targets = Array.from(body.querySelectorAll("p, h1, h2, h3, h4, h5, h6, td, th"));

  withLiteraStylesDisabled(doc, () => {
    for (const el of targets) {
      if (el.hasAttribute(FIGURE_ATTR)) continue;
      const tag = tagOf(el);

      let align =
        normalizeInlineAlign(el.getAttribute("align")) ??
        normalizeInlineAlign((el as HTMLElement).style?.textAlign);

      // Skip computed-style fallback on `th` because browser UA stylesheets
      // center `th` by default even when the author set no alignment.
      if (!align && tag !== "th") {
        align = resolvedComputedAlign(el, doc);
      }

      if (align) {
        el.setAttribute(ALIGN_ATTR, align);
      }
    }
  });
}
