/**
 * CFI-safe figure, caption (图题), and note (图注) tagging for EPUB chapters.
 *
 * Real-world EPUBs encode illustrations in many shapes beyond semantic
 * `<figure>` / `<figcaption>`: Duokan wrappers, `<p><img/></p>` followed by
 * a caption/note `<p>`, or `<div class="figure">` boxes. This pass adds only
 * `data-litera-figure*` attributes — never inserting, removing, or moving DOM
 * nodes — so EPUB CFIs, XPointers, highlights, and guide marks stay intact.
 */

export const FIGURE_ATTR = "data-litera-figure";
export const FIGURE_POS_ATTR = "data-litera-figure-pos";
export const FIGURE_KEEP_NEXT_ATTR = "data-litera-figure-keep-next";
export const FIGURE_FOLLOWS_ATTR = "data-litera-figure-follows";

export type FigureRole = "block" | "media" | "plate" | "caption" | "note";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const MAX_CLASSED_CAPTION_CHARS = 400;
const MAX_CONTAINER_CAPTION_CHARS = 240;
const MAX_PREFIX_CAPTION_CHARS = 180;
const MAX_PREFIX_NOTE_CHARS = 360;
const TINY_IMAGE_PX = 24;
const TINY_SQUARE_PX = 32;

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const INLINE_WRAPPERS = new Set(["a", "span", "em", "strong", "b", "i", "u", "small", "sub", "sup", "mark", "picture"]);
const CAPTION_CANDIDATE_TAGS = new Set(["p", "div", "figcaption", "span", "h4", "h5", "h6"]);
const CONTAINER_TAGS = new Set(["div", "section", "aside"]);

/** Classes that indicate an inline ornament, divider, or formula rather than a figure. */
const ORNAMENT_CLASS_RE =
  /(?:^|[-_\s])(?:ornament|divider|separator|sep|hr|rule|line|border|icon|emoji|formula|math|inline|dropcap|bullet|stamp|seal|glyph|char|hanzi|zi)(?:$|[-_\s\d])/i;
const ORNAMENT_SRC_RE = /(?:^|[/\\_-])(?:divider|ornament|separator|hr|line|icon|emoji|bullet|formula|math)(?:[-_.\d]|$)/i;

/** Classes that mark a wrapper `<div>` / `<section>` as a figure container. */
const FIGURE_CONTAINER_CLASS_RE =
  /(?:^|[-_\s])(?:duokan-image(?:-[a-z0-9]+)*|figure|fig[-_]?box|fig[-_]?wrap|img[-_]?box|img[-_]?wrap|image[-_]?box|image[-_]?wrap|pic[-_]?box|pic[-_]?wrap|photo[-_]?box|illust(?:ration)?|media[-_]?box|chatu|tu[-_]?box|tu[-_]?wrap)(?:$|[-_\s\d])/i;

/** Classes that explicitly identify a figure title / primary caption (图题 / 图说). */
const CAPTION_CLASS_RE =
  /(?:^|[-_\s])(?:duokan-image-maintitle|(?:fig)?caption|(?:fig|figure|img|image|pic|picture|photo|illust|chart|diagram|media)[-_]?(?:cap|caption|title|tit|desc|text|label)|tushuo|tu[-_]?shuo|tuti|tu[-_]?ti|tuming|tu[-_]?ming|pic[-_]?shuo|img[-_]?shuo|chatu[-_]?(?:title|caption|shuo)|tu[-_]?title)(?:$|[-_\s\d])/i;

/** Classes that explicitly identify a figure note / subtitle / source (图注 / 副题 / 来源). */
const NOTE_CLASS_RE =
  /(?:^|[-_\s])(?:duokan-image-subtitle|(?:fig|figure|img|image|pic|picture|photo|illust|chart|diagram|media)[-_]?(?:note|notes|sub|subtitle|source|src|credit|credits|remark|anno|annotation)|tuzhu|tu[-_]?zhu|tu[-_]?note|tu[-_]?source|tu[-_]?src|tu[-_]?remark|pic[-_]?note|img[-_]?note|photo[-_]?credit|image[-_]?credit|img[-_]?credit|fig[-_]?credit|source|credit)(?:$|[-_\s\d])/i;

/**
 * Unclassed caption text prefixes: e.g. "图 1-1 财政收支", "Figure 2: Overview".
 * Captures the delimiter after the figure number and the trailing text so
 * body sentences referencing a figure ("图 1 表明……", "Figure 1 shows…") can
 * be distinguished from true titles.
 */
const ZH_CAPTION_PREFIX_RE =
  /^(?:附?图|插图|示意图|图示|照片|图版)\s*(?:[0-9０-９一二三四五六七八九十百千IVXivx]+(?:[.\-—–·_][0-9０-９A-Za-z]+)*)(?:([\s:：.．、\-—–]+)(.*)|$)/;
const EN_CAPTION_PREFIX_RE =
  /^(?:fig(?:ure)?\.?|plate|chart|diagram|map|photo(?:graph)?|illustration|exhibit|scheme|graph)\s+(?:[0-9A-Za-z]+(?:[.\-][0-9A-Za-z]+)*)(?:([\s:.\-—–]+)(.*)|$)/i;

/** Verbs immediately following a figure number when prose talks *about* the figure. */
const ZH_PROSE_VERB_RE =
  /^(?:显示|表明|展示|说明了|反映|列出|给出|汇总|呈现|描绘|刻画|揭示|对比了|比较了|总结了|记录了|统计了|可见|可以|清晰地|清楚地|直观地|分别是|依次是|是|为|中|里|上|的)/;
const EN_PROSE_VERB_RE =
  /^(?:shows?|illustrates?|demonstrates?|depicts?|presents?|compares?|summarizes?|indicates?|reveals?|plots?|lists?|gives?|displays?|is|was|are|were|has|have|can|may|will|should)\b/i;

/** Unclassed figure note / source prefixes (图注 / 资料来源 / Note: / Source:). */
const NOTE_PREFIX_RE =
  /^(?:(?:图?注|说明|资料来源|数据来源|图片来源|来源|出处|引自|摄影|制图|绘图|改编自|摘自)\s*[:：]|(?:notes?|sources?|credits?|photo\s+credit|image\s+credit|courtesy\s+of|adapted\s+from|reprinted\s+from)\s*[:.]|[（(](?:资料来源|数据来源|图片来源|来源|图注|注|摄|绘)\s*[:：].+[）)]$)/i;

/** Placeholder alt text that carries no real caption value (e.g. "image001.png", "图"). */
const PLACEHOLDER_ALT_RE =
  /^(?:image|img|pic|picture|photo|figure|fig|cover|graphic|illustration|diagram|图|图片|插图)?[\s_\-#]*\d*(?:\.[a-z0-9]{2,5})?$/i;

function tagOf(el: Element): string {
  return (el.localName || el.tagName || "").toLowerCase();
}

function classText(el: Element): string {
  return el.getAttribute?.("class") ?? "";
}

function normalizedText(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

function parsePixelAttr(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.endsWith("%")) return null;
  const match = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmed);
  return match ? Number(match[1]) : null;
}

function isMediaLeaf(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === "img") return true;
  if (tag === "svg") {
    // Skip MathML-embedded SVGs or empty SVGs with no graphics.
    if (el.closest?.("math")) return false;
    return true;
  }
  return false;
}

function isOrnamentMedia(el: Element): boolean {
  const cls = classText(el);
  if (cls && ORNAMENT_CLASS_RE.test(cls)) return true;
  const src = el.getAttribute?.("src") ?? el.getAttribute?.("href") ?? "";
  if (src && ORNAMENT_SRC_RE.test(src)) return true;
  const w = parsePixelAttr(el.getAttribute?.("width") ?? null);
  const h = parsePixelAttr(el.getAttribute?.("height") ?? null);
  if (h !== null && h > 0 && h <= TINY_IMAGE_PX) return true;
  if (w !== null && h !== null && w > 0 && h > 0 && w <= TINY_SQUARE_PX && h <= TINY_SQUARE_PX) return true;
  return false;
}

/**
 * Inspect whether `container` holds ONLY standalone media element(s) (with
 * optional inline wrappers like `<a>`/`<span>` and whitespace, and NO text).
 */
function inspectMediaOnly(container: Element): { hasMedia: boolean; allOrnament: boolean } {
  let hasMedia = false;
  let hasSubstantive = false;

  const walk = (node: Node): boolean => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === TEXT_NODE) {
        if ((child.nodeValue ?? "").trim().length > 0) return false;
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const el = child as Element;
      const tag = tagOf(el);
      if (tag === "br" || tag === "source" || tag === "wbr") continue;
      if (isMediaLeaf(el)) {
        hasMedia = true;
        if (!isOrnamentMedia(el)) hasSubstantive = true;
        continue;
      }
      if (INLINE_WRAPPERS.has(tag)) {
        if (!walk(el)) return false;
        continue;
      }
      // Another block/unknown element means this isn't a bare media-only block.
      return false;
    }
    return true;
  };

  if (!walk(container) || !hasMedia) return { hasMedia: false, allOrnament: false };
  return { hasMedia: true, allOrnament: !hasSubstantive };
}

function hasCaptionClass(el: Element): boolean {
  const cls = classText(el);
  if (cls && CAPTION_CLASS_RE.test(cls)) return true;
  const role = el.getAttribute?.("role") ?? "";
  if (role === "doc-caption") return true;
  const epubType = el.getAttribute?.("epub:type") ?? el.getAttributeNS?.("http://www.idpf.org/2007/ops", "type") ?? "";
  return /\b(?:caption|title)\b/i.test(epubType);
}

function hasNoteClass(el: Element): boolean {
  const cls = classText(el);
  return Boolean(cls && NOTE_CLASS_RE.test(cls));
}

function isFigureContainerClass(el: Element): boolean {
  const cls = classText(el);
  return Boolean(cls && FIGURE_CONTAINER_CLASS_RE.test(cls));
}

function hasMultipleSentences(text: string): boolean {
  const zhStops = text.match(/。/g)?.length ?? 0;
  if (zhStops >= 2) return true;
  const enStops = text.match(/\.\s+[A-Z]/g)?.length ?? 0;
  return enStops >= 2;
}

/** True when `text` looks like a figure title (图题) rather than prose referencing a figure. */
export function isCaptionText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_PREFIX_CAPTION_CHARS) return false;
  if (hasMultipleSentences(trimmed)) return false;

  const zh = ZH_CAPTION_PREFIX_RE.exec(trimmed);
  if (zh) {
    const delimiter = zh[1] ?? "";
    const rest = (zh[2] ?? "").trim();
    const hasPunct = /[:：.．、\-—–]/.test(delimiter);
    if (!hasPunct && rest && ZH_PROSE_VERB_RE.test(rest)) return false;
    return true;
  }

  const en = EN_CAPTION_PREFIX_RE.exec(trimmed);
  if (en) {
    const delimiter = en[1] ?? "";
    const rest = (en[2] ?? "").trim();
    const hasPunct = /[:.\-—–]/.test(delimiter);
    if (!hasPunct && rest && EN_PROSE_VERB_RE.test(rest)) return false;
    return true;
  }

  return false;
}

/** True when `text` looks like a figure note, explanation, or source citation (图注 / 来源). */
export function isNoteText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_PREFIX_NOTE_CHARS) return false;
  return NOTE_PREFIX_RE.test(trimmed);
}

/** Filter out empty or generic filename-like `alt` strings before showing them as visible captions. */
export function isMeaningfulAlt(alt: string): boolean {
  const trimmed = alt.trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_ALT_RE.test(trimmed);
}

function canBeCaptionElement(el: Element): boolean {
  const tag = tagOf(el);
  if (!CAPTION_CANDIDATE_TAGS.has(tag)) return false;
  if (HEADING_TAGS.has(tag) && !hasCaptionClass(el) && !hasNoteClass(el)) return false;
  if (el.querySelector?.("img, svg, table, figure")) return false;
  if (el.getAttribute?.(FIGURE_ATTR)) return false;
  return true;
}

function classifyAdjacentText(
  el: Element,
  options: { afterCaption: boolean; insideFigureContainer: boolean },
): "caption" | "note" | null {
  if (!canBeCaptionElement(el)) return null;
  const text = normalizedText(el);
  if (!text) return null;

  const captionCls = hasCaptionClass(el);
  const noteCls = hasNoteClass(el);
  const captionTxt = isCaptionText(text);
  const noteTxt = isNoteText(text);

  if (options.afterCaption) {
    // After a primary caption, only accept notes/sources/subtitles — not a second unrelated paragraph.
    if (noteCls && text.length <= MAX_CLASSED_CAPTION_CHARS) return "note";
    if (noteTxt) return "note";
    if (options.insideFigureContainer && text.length <= MAX_CONTAINER_CAPTION_CHARS && !captionTxt) {
      return "note";
    }
    return null;
  }

  // Directly adjacent to the image (no caption yet):
  if (noteTxt) return "note";
  if (captionCls && text.length <= MAX_CLASSED_CAPTION_CHARS) return "caption";
  if (noteCls && text.length <= MAX_CLASSED_CAPTION_CHARS) {
    // Many Chinese EPUBs use `.tuzhu` for the sole caption under an image; promote it
    // to primary caption unless its text explicitly opens with a note/source marker.
    return "caption";
  }
  if (captionTxt) return "caption";
  if (options.insideFigureContainer && text.length <= MAX_CONTAINER_CAPTION_CHARS) {
    return "caption";
  }
  return null;
}

function couple(upper: Element, lower: Element): void {
  upper.setAttribute(FIGURE_KEEP_NEXT_ATTR, "");
  lower.setAttribute(FIGURE_FOLLOWS_ATTR, "");
}

function isWholePagePlate(doc: Document): boolean {
  const body = doc.body;
  if (!body) return false;
  if (normalizedText(body).length > 0) return false;
  const mediaCount = body.querySelectorAll("img, svg").length;
  return mediaCount === 1;
}

function markFigcaption(figure: Element): void {
  const figcaptions = Array.from(figure.children).filter((child) => tagOf(child) === "figcaption");
  if (figcaptions.length === 0) return;

  for (const figcaption of figcaptions) {
    // Check whether this figcaption sits *above* an image inside `<figure>`.
    let next = figcaption.nextElementSibling;
    while (next && !normalizedText(next) && !next.querySelector?.("img, svg") && !isMediaLeaf(next)) {
      next = next.nextElementSibling;
    }
    if (next && (isMediaLeaf(next) || next.querySelector?.("img, svg"))) {
      figcaption.setAttribute(FIGURE_POS_ATTR, "above");
      couple(figcaption, next);
    }

    // Distinguish primary caption vs secondary note paragraphs inside `<figcaption>`.
    const blocks = Array.from(figcaption.children).filter((child) => {
      const tag = tagOf(child);
      return (tag === "p" || tag === "div") && normalizedText(child).length > 0;
    });
    if (blocks.length >= 2) {
      for (let i = 1; i < blocks.length; i += 1) {
        const block = blocks[i];
        const text = normalizedText(block);
        if (hasNoteClass(block) || isNoteText(text)) {
          block.setAttribute(FIGURE_ATTR, "note");
          couple(blocks[i - 1], block);
        }
      }
    } else if (blocks.length === 1) {
      const only = blocks[0];
      if (isNoteText(normalizedText(only))) {
        only.setAttribute(FIGURE_ATTR, "note");
      }
    }
  }
}

function markAdjacentCaptions(
  anchor: Element,
  insideFigureContainer: boolean,
  options: { onlyTrailingNotes?: boolean } = {},
): void {
  if (!options.onlyTrailingNotes) {
    // 1. Check immediately preceding sibling for a caption *above* the image.
    const prev = anchor.previousElementSibling;
    if (prev && canBeCaptionElement(prev)) {
      const text = normalizedText(prev);
      const matchesAbove =
        (hasCaptionClass(prev) && text.length > 0 && text.length <= MAX_CLASSED_CAPTION_CHARS) ||
        isCaptionText(text);
      if (matchesAbove) {
        prev.setAttribute(FIGURE_ATTR, "caption");
        prev.setAttribute(FIGURE_POS_ATTR, "above");
        couple(prev, anchor);
      }
    }
  }

  // 2. Walk immediately following siblings for caption -> note(s) chain.
  let upper = anchor;
  let seenCaption = Boolean(options.onlyTrailingNotes);
  let cursor = anchor.nextElementSibling;
  while (cursor) {
    const role = classifyAdjacentText(cursor, {
      afterCaption: seenCaption,
      insideFigureContainer,
    });
    if (!role) break;
    cursor.setAttribute(FIGURE_ATTR, role);
    couple(upper, cursor);
    if (role === "caption") seenCaption = true;
    upper = cursor;
    cursor = cursor.nextElementSibling;
  }
}

function isEligibleBlockWrapper(el: Element, doc: Document): boolean {
  if (!CONTAINER_TAGS.has(tagOf(el))) return false;
  if (el.getAttribute(FIGURE_ATTR)) return false;
  if (el.closest?.("figure, table")) return false;
  // Don't tag a bare single-child chapter wrapper directly under `<body>` unless it has a figure class.
  if (el.parentElement === doc.body && doc.body.children.length === 1 && !isFigureContainerClass(el)) {
    return false;
  }
  const children = Array.from(el.children);
  if (children.length === 0) return false;
  let hasMedia = false;
  let hasCaptionOrNote = false;
  for (const child of children) {
    if (HEADING_TAGS.has(tagOf(child)) && !child.getAttribute(FIGURE_ATTR)) return false;
    const role = child.getAttribute(FIGURE_ATTR);
    if (role === "media" || isMediaLeaf(child)) {
      hasMedia = true;
      continue;
    }
    if (role === "caption" || role === "note" || tagOf(child) === "figcaption") {
      hasCaptionOrNote = true;
      continue;
    }
    if (tagOf(child) === "a" && inspectMediaOnly(child).hasMedia) {
      hasMedia = true;
      continue;
    }
    if (!normalizedText(child) && !child.querySelector?.("img, svg")) continue;
    // Any non-figure child (body paragraph, list, table, etc.) disqualifies this wrapper.
    return false;
  }
  // Ensure no loose prose text directly inside the wrapper.
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === TEXT_NODE && (node.nodeValue ?? "").trim().length > 0) return false;
  }
  return hasMedia && (hasCaptionOrNote || isFigureContainerClass(el));
}

/**
 * Tag figures, standalone media blocks, figure titles (图题), and figure notes
 * (图注) in one loaded EPUB chapter document using `data-litera-figure*`
 * attributes only. Safe to re-run; leaves DOM structure and CFIs unchanged.
 */
export function markReaderFigures(doc: Document): void {
  if (!doc.body) return;

  for (const el of doc.querySelectorAll(
    `[${FIGURE_ATTR}], [${FIGURE_POS_ATTR}], [${FIGURE_KEEP_NEXT_ATTR}], [${FIGURE_FOLLOWS_ATTR}]`,
  )) {
    el.removeAttribute(FIGURE_ATTR);
    el.removeAttribute(FIGURE_POS_ATTR);
    el.removeAttribute(FIGURE_KEEP_NEXT_ATTR);
    el.removeAttribute(FIGURE_FOLLOWS_ATTR);
  }

  // Whole-page single-image cover / plate: clear first-line indent without adding figure chrome.
  if (isWholePagePlate(doc)) {
    const media = doc.body.querySelector("img, svg");
    const wrapper = media?.closest?.("p, div");
    if (wrapper && wrapper !== doc.body) {
      wrapper.setAttribute(FIGURE_ATTR, "plate");
    }
    return;
  }

  // Pass 1: Semantic `<figure>` elements.
  for (const figure of doc.body.querySelectorAll("figure")) {
    if (figure.closest?.("table")) continue;
    // Tag any media-only `<p>`/`<div>` children inside `<figure>` so forced `<p>` margins clear.
    for (const child of Array.from(figure.children)) {
      const tag = tagOf(child);
      if ((tag === "p" || tag === "div") && inspectMediaOnly(child).hasMedia) {
        child.setAttribute(FIGURE_ATTR, "media");
      }
    }
    const hasInternalCaption = Array.from(figure.children).some((c) => tagOf(c) === "figcaption");
    if (hasInternalCaption) {
      markFigcaption(figure);
      markAdjacentCaptions(figure, false, { onlyTrailingNotes: true });
    } else {
      markAdjacentCaptions(figure, false);
    }
  }

  // Pass 2: Non-semantic standalone media blocks (`<p>` / `<div>` containing only image(s)).
  const mediaAnchors: { el: Element; insideContainer: boolean }[] = [];
  for (const el of doc.body.querySelectorAll("p, div")) {
    if (el.getAttribute(FIGURE_ATTR)) continue;
    if (el.closest?.("figure, table")) continue;
    const { hasMedia, allOrnament } = inspectMediaOnly(el);
    if (!hasMedia) continue;
    // Skip outer div if it wraps a child `<p>`/`<div>` — we only inspect direct inline trees,
    // so `inspectMediaOnly` already rejects divs containing `<p>` or nested `<div>`.
    if (allOrnament) {
      el.setAttribute(FIGURE_ATTR, "plate");
      continue;
    }
    el.setAttribute(FIGURE_ATTR, "media");
    const parent = el.parentElement;
    const insideContainer = Boolean(parent && parent !== doc.body && isFigureContainerClass(parent));
    mediaAnchors.push({ el, insideContainer });
  }

  // Pass 3: Bare `<img>` / `<svg>` directly inside `<body>` or a block wrapper (e.g. `.duokan-image-single`).
  const containers: Element[] = [doc.body, ...Array.from(doc.body.querySelectorAll("div, section, aside"))];
  for (const container of containers) {
    if (container !== doc.body && (container.getAttribute(FIGURE_ATTR) || container.closest?.("figure, table"))) {
      continue;
    }
    const insideContainer = container !== doc.body && isFigureContainerClass(container);
    for (const child of Array.from(container.children)) {
      if (child.getAttribute(FIGURE_ATTR)) continue;
      if (isMediaLeaf(child) && !isOrnamentMedia(child)) {
        mediaAnchors.push({ el: child, insideContainer });
      } else if (tagOf(child) === "a" && inspectMediaOnly(child).hasMedia && !inspectMediaOnly(child).allOrnament) {
        mediaAnchors.push({ el: child, insideContainer });
      }
    }
  }

  // Pass 4: Pair each media anchor with adjacent caption(s) and note(s).
  for (const { el, insideContainer } of mediaAnchors) {
    markAdjacentCaptions(el, insideContainer);
  }

  // Pass 5: Mark clean wrapper `<div>` / `<section>` containers as `block` for `break-inside: avoid`.
  const wrappers = Array.from(doc.body.querySelectorAll("div, section, aside"));
  // Process innermost wrappers first so nested figure wrappers don't confuse outer ones.
  for (let i = wrappers.length - 1; i >= 0; i -= 1) {
    const wrapper = wrappers[i];
    if (isEligibleBlockWrapper(wrapper, doc)) {
      wrapper.setAttribute(FIGURE_ATTR, "block");
    }
  }
}

/**
 * Extract the figure caption (图题) and note (图注) associated with an `<img>`
 * or SVG `<image>` element in a loaded chapter document (for `ImageViewer`).
 */
export function extractFigureMetadata(mediaEl: Element): { caption?: string; note?: string } {
  const captions: string[] = [];
  const notes: string[] = [];

  const collectFromFigcaption = (figcaption: Element) => {
    const noteEls = Array.from(figcaption.querySelectorAll(`[${FIGURE_ATTR}="note"]`));
    if (noteEls.length === 0) {
      const text = normalizedText(figcaption);
      if (text) captions.push(text);
      return;
    }
    const noteSet = new Set(noteEls);
    for (const child of Array.from(figcaption.children)) {
      const text = normalizedText(child);
      if (!text) continue;
      if (noteSet.has(child)) notes.push(text);
      else captions.push(text);
    }
    if (captions.length === 0 && notes.length === 0) {
      const text = normalizedText(figcaption);
      if (text) captions.push(text);
    }
  };

  // 1. Inside semantic `<figure>`
  const figure = mediaEl.closest?.("figure");
  if (figure) {
    const figcaptions = Array.from(figure.children).filter((c) => tagOf(c) === "figcaption");
    if (figcaptions.length > 0) {
      for (const fc of figcaptions) collectFromFigcaption(fc);
      let cursor = figure.nextElementSibling;
      while (cursor && cursor.getAttribute?.(FIGURE_ATTR) === "note") {
        const text = normalizedText(cursor);
        if (text) notes.push(text);
        cursor = cursor.nextElementSibling;
      }
      return {
        ...(captions.length > 0 ? { caption: captions.join("\n") } : {}),
        ...(notes.length > 0 ? { note: notes.join("\n") } : {}),
      };
    }
  }

  // 2. Inside tagged `[data-litera-figure="block"]`
  const block = mediaEl.closest?.(`[${FIGURE_ATTR}="block"]`);
  if (block) {
    for (const child of Array.from(block.children)) {
      const role = child.getAttribute?.(FIGURE_ATTR);
      const text = normalizedText(child);
      if (!text) continue;
      if (role === "caption") captions.push(text);
      else if (role === "note") notes.push(text);
    }
    if (captions.length > 0 || notes.length > 0) {
      return {
        ...(captions.length > 0 ? { caption: captions.join("\n") } : {}),
        ...(notes.length > 0 ? { note: notes.join("\n") } : {}),
      };
    }
  }

  // 3. Adjacent tagged caption/note siblings around the media anchor (or `<figure>` without `<figcaption>`)
  const anchor =
    figure ??
    mediaEl.closest?.(`[${FIGURE_ATTR}="media"]`) ??
    (tagOf(mediaEl) === "image" ? mediaEl.closest?.("svg") : null) ??
    mediaEl;

  const prev = anchor.previousElementSibling;
  if (prev?.getAttribute?.(FIGURE_ATTR) === "caption" && prev.getAttribute?.(FIGURE_POS_ATTR) === "above") {
    const text = normalizedText(prev);
    if (text) captions.push(text);
  }

  let cursor = anchor.nextElementSibling;
  while (cursor) {
    const role = cursor.getAttribute?.(FIGURE_ATTR);
    if (role !== "caption" && role !== "note") break;
    const text = normalizedText(cursor);
    if (text) {
      if (role === "caption") captions.push(text);
      else notes.push(text);
    }
    cursor = cursor.nextElementSibling;
  }

  return {
    ...(captions.length > 0 ? { caption: captions.join("\n") } : {}),
    ...(notes.length > 0 ? { note: notes.join("\n") } : {}),
  };
}
