import type { ReadingSettings } from "@/types/library";
import { READER_THEME_PALETTE } from "@/lib/reader-palette";

export const FONT_FAMILIES = [
  { value: "serif", label: "衬线", css: "serif" },
  { value: "sans-serif", label: "无衬线", css: "sans-serif" },
  { value: "monospace", label: "等宽", css: "monospace" },
] as const;
export const THEMES = ["light", "dark", "system"] as const;
export const TEXT_ALIGNS = [
  { value: "start", label: "左齐" },
  { value: "justify", label: "两端" },
] as const;

export type TextAlignValue = (typeof TEXT_ALIGNS)[number]["value"];
export type TypographyKey =
  | "fontSize"
  | "fontFamily"
  | "fontWeight"
  | "lineHeight"
  | "contentWidth"
  | "pagePadding"
  | "textAlign"
  | "letterSpacing"
  | "paragraphSpacing"
  | "firstLineIndent"
  | "columnCount"
  | "overrideFont"
  | "overrideLayout";

export const TYPOGRAPHY_KEYS: TypographyKey[] = [
  "fontSize",
  "fontFamily",
  "fontWeight",
  "lineHeight",
  "contentWidth",
  "pagePadding",
  "textAlign",
  "letterSpacing",
  "paragraphSpacing",
  "firstLineIndent",
  "columnCount",
  "overrideFont",
  "overrideLayout",
];

export const TYPOGRAPHY_RANGES = {
  fontSize: { min: 12, max: 32, step: 1, unit: "px" },
  fontWeight: { min: 300, max: 700, step: 50, unit: "" },
  lineHeight: { min: 1.2, max: 2.4, step: 0.05, unit: "" },
  contentWidth: { min: 28, max: 60, step: 1, unit: "em" },
  pagePadding: { min: 0.5, max: 4, step: 0.25, unit: "rem" },
  letterSpacing: { min: -0.05, max: 0.2, step: 0.01, unit: "em" },
  paragraphSpacing: { min: 0, max: 2, step: 0.05, unit: "em" },
  firstLineIndent: { min: 0, max: 3, step: 0.1, unit: "em" },
  columnCount: { min: 1, max: 3, step: 1, unit: "" },
} as const;

export type ContinuousKey = keyof typeof TYPOGRAPHY_RANGES;

export const DEFAULT_FONT_SIZE = 16;
export const DEFAULT_FONT_FAMILY = "serif";
export const DEFAULT_FONT_WEIGHT = 400;
export const DEFAULT_THEME = "light";
export const DEFAULT_LINE_HEIGHT = 1.7;
export const DEFAULT_CONTENT_WIDTH = 42;
export const DEFAULT_PAGE_PADDING = 1.75;
export const DEFAULT_TEXT_ALIGN: TextAlignValue = "start";
export const DEFAULT_LETTER_SPACING = 0;
export const DEFAULT_PARAGRAPH_SPACING = 1;
export const DEFAULT_FIRST_LINE_INDENT = 0;
export const DEFAULT_COLUMN_COUNT = 2;
export const DEFAULT_OVERRIDE_FONT = false;
export const DEFAULT_OVERRIDE_LAYOUT = false;

const LINE_HEIGHT_ENUM: Record<string, number> = {
  compact: 1.4,
  normal: 1.7,
  relaxed: 2.0,
};

const PAGE_MARGIN_ENUM: Record<string, { contentWidth: number; pagePadding: number }> = {
  narrow: { contentWidth: 36, pagePadding: 1.25 },
  normal: { contentWidth: 42, pagePadding: 1.75 },
  wide: { contentWidth: 52, pagePadding: 2.5 },
};

export interface TypographyDefaults {
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  lineHeight: number;
  contentWidth: number;
  pagePadding: number;
  textAlign: TextAlignValue;
  letterSpacing: number;
  paragraphSpacing: number;
  firstLineIndent: number;
  columnCount: number;
  overrideFont: boolean;
  overrideLayout: boolean;
}

export const DEFAULT_TYPOGRAPHY: TypographyDefaults = {
  fontSize: DEFAULT_FONT_SIZE,
  fontFamily: DEFAULT_FONT_FAMILY,
  fontWeight: DEFAULT_FONT_WEIGHT,
  lineHeight: DEFAULT_LINE_HEIGHT,
  contentWidth: DEFAULT_CONTENT_WIDTH,
  pagePadding: DEFAULT_PAGE_PADDING,
  textAlign: DEFAULT_TEXT_ALIGN,
  letterSpacing: DEFAULT_LETTER_SPACING,
  paragraphSpacing: DEFAULT_PARAGRAPH_SPACING,
  firstLineIndent: DEFAULT_FIRST_LINE_INDENT,
  columnCount: DEFAULT_COLUMN_COUNT,
  overrideFont: DEFAULT_OVERRIDE_FONT,
  overrideLayout: DEFAULT_OVERRIDE_LAYOUT,
};

export interface ReaderStyleState extends TypographyDefaults {
  theme: string;
}

export function isTextAlign(value: string | undefined): value is TextAlignValue {
  return TEXT_ALIGNS.some((item) => item.value === value);
}

const MAX_FONT_FAMILY_CHARS = 128;

export function isGenericFontFamily(
  value: string,
): value is (typeof FONT_FAMILIES)[number]["value"] {
  return FONT_FAMILIES.some((item) => item.value === value);
}

export function isFontFamily(value: string | undefined): boolean {
  if (value == null) return false;
  if (isGenericFontFamily(value)) return true;
  const trimmed = value.trim();
  if (!trimmed || [...trimmed].length > MAX_FONT_FAMILY_CHARS) return false;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || ch === ";" || ch === "{" || ch === "}") return false;
  }
  return true;
}

/** Quote a named family and append `, serif` so a missing face degrades in CSS. */
export function cssFontFamily(value: string): string {
  if (isGenericFontFamily(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}", serif`;
}

export function normalizeTextAlign(value?: string): TextAlignValue {
  return isTextAlign(value) ? value : DEFAULT_TEXT_ALIGN;
}

export function stepDecimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

export function clampSnap(value: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(value)) return min;
  const snapped = Math.round((value - min) / step) * step + min;
  const clamped = Math.min(max, Math.max(min, snapped));
  return Number(clamped.toFixed(stepDecimals(step)));
}

export function formatTypographyValue(key: ContinuousKey, value: number): string {
  const spec = TYPOGRAPHY_RANGES[key];
  const text = value.toFixed(stepDecimals(spec.step));
  return spec.unit ? `${text}${spec.unit}` : text;
}

export function migrateLineHeight(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    if (value in LINE_HEIGHT_ENUM) return LINE_HEIGHT_ENUM[value];
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function splitPageMargin(
  value: string | undefined,
): { contentWidth: number; pagePadding: number } | undefined {
  if (!value) return undefined;
  return PAGE_MARGIN_ENUM[value];
}

function normalizeContinuous(key: ContinuousKey, value: unknown): number {
  const spec = TYPOGRAPHY_RANGES[key];
  const resolved = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_TYPOGRAPHY[key];
  return clampSnap(resolved, spec.min, spec.max, spec.step);
}

export function normalizeSettings(
  settings?: ReadingSettings,
  preferences?: Partial<TypographyDefaults> & { theme?: string; pageMargin?: string },
): ReaderStyleState {
  const bookMargin = splitPageMargin(settings?.pageMargin);
  const prefMargin = splitPageMargin(preferences?.pageMargin);
  return {
    fontSize: normalizeContinuous("fontSize", settings?.fontSize ?? preferences?.fontSize),
    fontFamily: isFontFamily(settings?.fontFamily)
      ? settings!.fontFamily!
      : isFontFamily(preferences?.fontFamily)
        ? preferences!.fontFamily!
        : DEFAULT_FONT_FAMILY,
    fontWeight: normalizeContinuous("fontWeight", settings?.fontWeight ?? preferences?.fontWeight),
    theme: preferences?.theme ?? DEFAULT_THEME,
    lineHeight: normalizeContinuous(
      "lineHeight",
      migrateLineHeight(settings?.lineHeight) ?? migrateLineHeight(preferences?.lineHeight),
    ),
    contentWidth: normalizeContinuous(
      "contentWidth",
      settings?.contentWidth ?? bookMargin?.contentWidth ?? preferences?.contentWidth ?? prefMargin?.contentWidth,
    ),
    pagePadding: normalizeContinuous(
      "pagePadding",
      settings?.pagePadding ?? bookMargin?.pagePadding ?? preferences?.pagePadding ?? prefMargin?.pagePadding,
    ),
    textAlign: normalizeTextAlign(settings?.textAlign ?? preferences?.textAlign),
    letterSpacing: normalizeContinuous(
      "letterSpacing",
      settings?.letterSpacing ?? preferences?.letterSpacing,
    ),
    paragraphSpacing: normalizeContinuous(
      "paragraphSpacing",
      settings?.paragraphSpacing ?? preferences?.paragraphSpacing,
    ),
    firstLineIndent: normalizeContinuous(
      "firstLineIndent",
      settings?.firstLineIndent ?? preferences?.firstLineIndent,
    ),
    columnCount: normalizeContinuous(
      "columnCount",
      settings?.columnCount ?? preferences?.columnCount,
    ),
    overrideFont: settings?.overrideFont ?? preferences?.overrideFont ?? DEFAULT_OVERRIDE_FONT,
    overrideLayout:
      settings?.overrideLayout ?? preferences?.overrideLayout ?? DEFAULT_OVERRIDE_LAYOUT,
  };
}

type TypographyValue = number | string | boolean;

function materializeOverrides(
  overrides?: ReadingSettings,
): Partial<Record<TypographyKey, TypographyValue>> {
  if (!overrides) return {};
  const result: Partial<Record<TypographyKey, TypographyValue>> = {};
  if (overrides.fontSize != null) result.fontSize = overrides.fontSize;
  if (overrides.fontFamily) result.fontFamily = overrides.fontFamily;
  if (overrides.fontWeight != null) result.fontWeight = overrides.fontWeight;
  const lineHeight = migrateLineHeight(overrides.lineHeight);
  if (lineHeight != null) result.lineHeight = lineHeight;
  const split = splitPageMargin(overrides.pageMargin);
  if (overrides.contentWidth != null) result.contentWidth = overrides.contentWidth;
  else if (split) result.contentWidth = split.contentWidth;
  if (overrides.pagePadding != null) result.pagePadding = overrides.pagePadding;
  else if (split) result.pagePadding = split.pagePadding;
  if (overrides.textAlign) result.textAlign = overrides.textAlign;
  if (overrides.letterSpacing != null) result.letterSpacing = overrides.letterSpacing;
  if (overrides.paragraphSpacing != null) result.paragraphSpacing = overrides.paragraphSpacing;
  if (overrides.firstLineIndent != null) result.firstLineIndent = overrides.firstLineIndent;
  if (overrides.columnCount != null) result.columnCount = overrides.columnCount;
  if (overrides.overrideFont != null) result.overrideFont = overrides.overrideFont;
  if (overrides.overrideLayout != null) result.overrideLayout = overrides.overrideLayout;
  return result;
}

export function isTypographyOverridden(
  settings: ReadingSettings | undefined,
  key: TypographyKey,
): boolean {
  if (!settings) return false;
  if (key === "contentWidth" || key === "pagePadding") {
    return settings[key] != null || Boolean(settings.pageMargin);
  }
  return settings[key] != null;
}

/** Persistable per-book snapshot. Omit a typography key to restore that default. */
export function bookSettingsSnapshot(
  overrides: ReadingSettings | undefined,
  set?: Partial<Pick<ReaderStyleState, TypographyKey>>,
  omit?: TypographyKey,
): ReadingSettings {
  const next = { ...materializeOverrides(overrides), ...set };
  if (omit) delete next[omit];
  const snapshot: ReadingSettings = {};
  for (const key of TYPOGRAPHY_KEYS) {
    const value = next[key];
    if (value != null) {
      (snapshot as Record<string, TypographyValue>)[key] = value;
    }
  }
  return snapshot;
}

const PREVIEW_SELECTOR = ".litera-typography-preview";

/** Typography-only preview CSS scoped to `.litera-typography-preview`.
 *  Strips the THEME_CSS branch so no global html/body background is injected. */
export function generatePreviewCss(state: ReaderStyleState): string {
  return `${PREVIEW_SELECTOR} { font-family: ${cssFontFamily(state.fontFamily)}; font-size: ${state.fontSize}px; font-weight: ${state.fontWeight}; line-height: ${state.lineHeight}; letter-spacing: ${state.letterSpacing}em; max-width: ${state.contentWidth}em; margin-inline: auto; padding-inline: ${state.pagePadding}rem; text-align: ${state.textAlign}; }
${PREVIEW_SELECTOR} p { margin-block-start: 0; margin-block-end: ${state.paragraphSpacing}em; text-indent: ${state.firstLineIndent}em; }`;
}

const NOTEREF_ACCENT_LIGHT = READER_THEME_PALETTE.light.noterefAccent;
const NOTEREF_ACCENT_DARK = READER_THEME_PALETTE.dark.noterefAccent;

/** Academic superscript style for footnote reference marks.
 *  EPUB XHTML chapters are parsed as XML, where `epub:type` is a namespaced
 *  attribute: `[epub|type]` (with the `@namespace` prefix below) matches there,
 *  while `[epub\\:type]` covers the literal attribute in HTML-parsed docs.
 *  Real-world books also write references as `<a href><sup>1</sup></a>` (the
 *  `sup` inside the link, often with a cross-file href): `a[href] > sup`
 *  styles the visible mark regardless of href target, and `a[href]:has(> sup)`
 *  de-underlines and colors the wrapper link (a sup-side `text-decoration: none`
 *  cannot remove decoration propagated from the ancestor `a`). The child
 *  combinators keep sibling note-body markers (`<a id></a><sup>①</sup>`) unstyled. */
const EPUB_NAMESPACE = '@namespace epub url("http://www.idpf.org/2007/ops");';
function noterefCss(accent: string): string {
  return `a[epub\\:type~="noteref"], a[epub|type~="noteref"], sup > a[href^="#"] { font-size: 0.83em !important; vertical-align: super !important; line-height: 0 !important; text-decoration: none !important; color: ${accent} !important; }
a[href] > sup { font-size: 0.83em !important; vertical-align: super !important; line-height: 0 !important; color: ${accent} !important; }
a[href]:has(> sup) { text-decoration: none !important; color: ${accent} !important; }`;
}

const NON_BOX_ASIDE_EXCLUDES =
  '[epub|type~="footnote"], [epub|type~="endnote"], [epub|type~="rearnote"], [epub|type~="note"], [epub|type~="pagebreak"], [epub|type~="toc"], [epub|type~="landmarks"], [epub\\:type~="footnote"], [epub\\:type~="endnote"], [epub\\:type~="rearnote"], [epub\\:type~="note"], [epub\\:type~="pagebreak"], [epub\\:type~="toc"], [epub\\:type~="landmarks"], [role="doc-footnote"], [role="doc-endnote"], [role="doc-rearnote"], [role="doc-pagebreak"], [data-litera-figure], [data-litera-note]';

const BOX_SELECTOR =
  `aside:not(${NON_BOX_ASIDE_EXCLUDES}), [epub|type~="sidebar"], [epub\\:type~="sidebar"], [epub|type~="tip"], [epub\\:type~="tip"], [epub|type~="notice"], [epub\\:type~="notice"], [epub|type~="warning"], [epub\\:type~="warning"], [epub|type~="case-study"], [epub\\:type~="case-study"], [data-litera-box="block"]`;

const FOOTNOTE_SECTION_SELECTOR =
  '[epub|type~="footnotes"], [epub\\:type~="footnotes"], [epub|type~="endnotes"], [epub\\:type~="endnotes"], [epub|type~="rearnotes"], [epub\\:type~="rearnotes"], [role="doc-endnotes"], [role="doc-footnotes"], [data-litera-note="section"]';

const FOOTNOTE_ITEM_SELECTOR =
  '[epub|type~="footnote"], [epub\\:type~="footnote"], [epub|type~="endnote"], [epub\\:type~="endnote"], [epub|type~="rearnote"], [epub\\:type~="rearnote"], [role="doc-footnote"], [role="doc-endnote"], [role="doc-rearnote"], [data-litera-note="item"]';

/** The page stays transparent in both themes so the surface hosting the Book
 *  (the reader pane, or Agent mode's floating card) supplies its color.
 *  `!important` wipes out a book's own page color, which foliate would otherwise
 *  paint across the whole pane; the text color is forced with it, so a book
 *  whose body pairs a dark page with light text stays readable. */
const THEME_CSS: Record<string, string> = {
  light: `html, body { background: transparent !important; color: ${READER_THEME_PALETTE.light.ink} !important; }`,
  dark: `html, body { background: transparent !important; color: ${READER_THEME_PALETTE.dark.ink} !important; }
:where(:is(p, div, section, article, header, footer, main, li, dt, dd, h1, h2, h3, h4, h5, h6, td, th):not([data-litera-figure="caption"], [data-litera-figure="note"])) { color: inherit !important; }
:where(p, li, blockquote, dd, td, th, h1, h2, h3, h4, h5, h6) :where(span, em, strong, b, i, small) { color: inherit !important; }
:where(div, section, article, header, footer, main, p, blockquote, table, td) { background-color: transparent !important; }
a { color: ${READER_THEME_PALETTE.dark.link} !important; }
img { filter: brightness(0.8) !important; }
blockquote { border-color: color-mix(in srgb, currentColor 22%, transparent) !important; color: color-mix(in srgb, ${READER_THEME_PALETTE.dark.ink} 80%, transparent) !important; }
blockquote > :is(footer, cite) { color: color-mix(in srgb, ${READER_THEME_PALETTE.dark.ink} 68%, transparent) !important; }
:is(table) :is(th, td) { border-color: color-mix(in srgb, currentColor 22%, transparent) !important; }
:is(table) th { background-color: color-mix(in srgb, currentColor 6%, transparent) !important; }
figcaption, table caption, [data-litera-figure="caption"] { color: color-mix(in srgb, ${READER_THEME_PALETTE.dark.ink} 86%, transparent) !important; }
[data-litera-figure="note"] { color: color-mix(in srgb, ${READER_THEME_PALETTE.dark.ink} 76%, transparent) !important; }
:is(${FOOTNOTE_SECTION_SELECTOR}, ${FOOTNOTE_ITEM_SELECTOR}) { background-color: transparent !important; border-color: color-mix(in srgb, currentColor 18%, transparent) !important; color: color-mix(in srgb, ${READER_THEME_PALETTE.dark.ink} 88%, transparent) !important; }
:is(${BOX_SELECTOR}) { background-color: color-mix(in srgb, currentColor 6%, transparent) !important; border-color: color-mix(in srgb, currentColor 18%, transparent) !important; color: inherit !important; }
:is(${BOX_SELECTOR}) :is(p, li, dt, dd, h1, h2, h3, h4, h5, h6):not([data-litera-figure="caption"], [data-litera-figure="note"]) { color: inherit !important; }
[data-litera-box="title"] { background-color: transparent !important; border-color: color-mix(in srgb, currentColor 18%, transparent) !important; color: inherit !important; }
pre { background-color: color-mix(in srgb, currentColor 5%, transparent) !important; border-color: color-mix(in srgb, currentColor 14%, transparent) !important; color: inherit !important; }
:not(pre) > code, kbd { background-color: color-mix(in srgb, currentColor 7%, transparent) !important; border-color: color-mix(in srgb, currentColor 20%, transparent) !important; color: inherit !important; }
mark { background-color: color-mix(in srgb, ${READER_THEME_PALETTE.dark.mark} 28%, transparent) !important; color: inherit !important; }`,
};

/** Pictures open in the viewer on click (see `opensImageViewer`); links keep their pointer. */
const IMAGE_CURSOR_CSS = "img, svg image { cursor: zoom-in; } a[href] img, a[href] image { cursor: pointer; }";

/** Progressive micro-typography for long-form reading comfort: CJK punctuation
 *  trimming, automatic CJK-Latin spacing, optical hanging punctuation, strict
 *  line breaking, and paginated orphan/widow control. All in `:where()` so
 *  author rules still win and CFIs stay untouched. */
function microTypographyCss(textAlign: TextAlignValue): string {
  const base = `:where(html, body) { line-break: strict; hanging-punctuation: allow-end last; text-autospace: normal; text-spacing-trim: trim-start; }
:where(p, li, blockquote, dd) { orphans: 2; widows: 2; }`;
  if (textAlign === "justify") {
    return `${base}
:where(p, li, blockquote, dd) { hyphens: auto; -webkit-hyphens: auto; hyphenate-limit-chars: 6 3 2; }`;
  }
  return base;
}

/** Keep inline superscripts and subscripts from inflating the height of their line box. */
const SUP_SUB_CSS = ":where(sup, sub) { line-height: 0; }";

/** Prevent orphaned headings at column/page bottoms, balance multi-line titles,
 *  provide clean fallback visual hierarchy, and clear forced paragraph rules
 *  inside headings that wrap a `<p>`. */
const HEADING_CSS = `:where(h1, h2, h3, h4, h5, h6) { font-weight: 600; line-height: 1.35; text-wrap: balance; text-indent: 0; break-after: avoid; page-break-after: avoid; hyphens: none; -webkit-hyphens: none; }
:where(h1) { font-size: 1.5em; margin-block: 1.4em 0.8em; }
:where(h2) { font-size: 1.28em; margin-block: 1.3em 0.65em; }
:where(h3) { font-size: 1.12em; margin-block: 1.15em 0.5em; }
:where(h4, h5, h6) { font-size: 1em; margin-block: 1em 0.45em; }
:where(h1, h2, h3, h4, h5, h6) p { text-indent: 0 !important; margin-block-end: 0 !important; }`;

/** Clean list and definition-list fallbacks plus defensive overrides against
 *  forced paragraph first-line indent and redundant trailing paragraph spacing. */
const LIST_CSS = `:where(ul, ol) { margin-block: 0.75em; padding-inline-start: 1.6em; }
:where(ul, ol) :where(ul, ol) { margin-block: 0.25em; }
:where(li) { margin-block: 0.25em; }
:where(dl) { margin-block: 1em; }
:where(dt) { font-weight: 600; margin-block-start: 0.75em; break-after: avoid; page-break-after: avoid; }
:where(dl > dt:first-child) { margin-block-start: 0; }
:where(dd) { margin-inline-start: 1.5em; margin-block: 0.25em 0.5em; }
:where(li, dt, dd) p { text-indent: 0 !important; }
:where(li, dt, dd) > p:last-child { margin-block-end: 0 !important; }`;

/** Code block and inline code styling. `pre` forces wrapping so long lines
 *  never clip inside paginated columns; aesthetic defaults stay in `:where()`
 *  so publisher styling wins. */
const CODE_CSS = `pre { white-space: pre-wrap !important; overflow-wrap: anywhere; max-width: 100%; box-sizing: border-box; }
:where(pre, code, kbd, samp) { hyphens: none; -webkit-hyphens: none; text-autospace: no-autospace; text-spacing-trim: space-all; }
:where(pre) { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.88em; line-height: 1.5; margin-block: 1em; padding: 0.75em 1em; border-radius: 4px; background: color-mix(in srgb, currentColor 5%, transparent); border: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
:where(code, kbd, samp) { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }
:where(:not(pre) > code) { padding: 0.1em 0.3em; border-radius: 3px; background: color-mix(in srgb, currentColor 6%, transparent); }
:where(pre code) { font-size: inherit; background: none; padding: 0; border-radius: 0; }
:where(kbd) { padding: 0.1em 0.35em; border-radius: 3px; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); background: color-mix(in srgb, currentColor 5%, transparent); }
:where(pre) p { text-indent: 0 !important; margin-block-end: 0 !important; }`;

/** Fallback editorial card styling for sidebars, callouts, and framed boxes.
 *  Aesthetic defaults stay in `:where()` (zero specificity) so publisher
 *  styling wins in light mode; defensive rules keep box titles unindented
 *  and drop trailing paragraph spacing so bottom padding stays balanced. */
const BOX_CSS = `:where(${BOX_SELECTOR}) { display: block; box-sizing: border-box; margin-block: 1.25em; padding: 0.9em 1.1em; border: 1px solid color-mix(in srgb, currentColor 14%, transparent); border-radius: 4px; background: color-mix(in srgb, currentColor 4%, transparent); }
:where(${BOX_SELECTOR}) > :where(:first-child) { margin-block-start: 0; }
:where(${BOX_SELECTOR}) > :where(h1, h2, h3, h4, h5, h6):first-child, :where([data-litera-box="title"]) { font-weight: 600; line-height: 1.4; margin-block: 0 0.5em; break-after: avoid; page-break-after: avoid; }
[data-litera-box="title"], [data-litera-box="title"] p, :where(${BOX_SELECTOR}) > :where(header) p { text-indent: 0 !important; }
[data-litera-box="title"]:not(:last-child) { margin-block-end: 0.5em !important; }
:where(${BOX_SELECTOR}) > :is(p, ul, ol, dl, pre, blockquote):last-child, :where(${BOX_SELECTOR}) > :where(div):only-child > :is(p, ul, ol, dl, pre, blockquote):last-child { margin-block-end: 0 !important; }`;

/** Compact editorial styling for chapter-end footnote / endnote sections and
 *  individual note bodies so notes stay visually subordinate to body prose. */
const FOOTNOTE_CSS = `:where(${FOOTNOTE_SECTION_SELECTOR}) { margin-block: 1.8em 1em; padding-block-start: 0.9em; border-block-start: 1px solid color-mix(in srgb, currentColor 16%, transparent); font-size: 0.92rem; line-height: 1.6; color: color-mix(in srgb, currentColor 88%, transparent); }
:where(${FOOTNOTE_SECTION_SELECTOR}) > :where(:first-child) { margin-block-start: 0; }
:where(${FOOTNOTE_ITEM_SELECTOR}) { font-size: 0.92rem; line-height: 1.6; color: color-mix(in srgb, currentColor 88%, transparent); margin-block: 0.4em; }
:where(${FOOTNOTE_SECTION_SELECTOR}) :where(${FOOTNOTE_ITEM_SELECTOR}) { font-size: inherit; color: inherit; }
:where([data-litera-note-first]) { margin-block-start: 1.8em; padding-block-start: 0.9em; border-block-start: 1px solid color-mix(in srgb, currentColor 16%, transparent); }
:where(a[epub|type~="backlink"], a[epub\\:type~="backlink"], a[role="doc-backlink"]) { text-decoration: none; opacity: 0.85; }
:where(${FOOTNOTE_SECTION_SELECTOR}, ${FOOTNOTE_ITEM_SELECTOR}) p, :where(${FOOTNOTE_ITEM_SELECTOR}) { text-indent: 0 !important; }
:where(${FOOTNOTE_ITEM_SELECTOR}) > p:last-child { margin-block-end: 0 !important; }
:where(${FOOTNOTE_SECTION_SELECTOR}) > :is(p, ol, ul, aside, div):last-child { margin-block-end: 0 !important; }`;

/** Centered and right-aligned paragraphs (epigraphs, dates, signatures) must
 *  never receive forced first-line indentation, which visibly shifts them off axis. */
const ALIGN_CSS = `p:is([align="center"], [align="right"], [style*="text-align: center" i], [style*="text-align:center" i], [style*="text-align: right" i], [style*="text-align:right" i], [data-litera-align="center"], [data-litera-align="right"]) { text-indent: 0 !important; }`;

/** Fallback grid for data tables: browsers draw none, so unstyled books show bare
 *  floating text. Wrapped in `:where()` (zero specificity) so any table styling
 *  the book ships wins; `border="0"` / `role="presentation"` layout tables stay
 *  borderless. Lines derive from `currentColor`, so both themes work. Cell
 *  paragraphs drop the first-line indent and trailing margin. */
const TABLE_SELECTOR = ':where(table:not([border="0"], [role="presentation"]))';
const TABLE_CSS = `:where(table) { max-width: 100%; font-variant-numeric: tabular-nums; hyphens: none; -webkit-hyphens: none; }
${TABLE_SELECTOR} { border-collapse: collapse; margin-block: 1em; font-size: 0.9rem; line-height: 1.5; }
${TABLE_SELECTOR} :where(th, td) { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: 0.35em 0.6em; vertical-align: top; }
${TABLE_SELECTOR} :where(th) { background: color-mix(in srgb, currentColor 6%, transparent); font-weight: 600; text-align: start; }
:where(table) :where(caption) { font-size: 0.92rem; line-height: 1.55; letter-spacing: 0.01em; color: color-mix(in srgb, currentColor 86%, transparent); margin-block-end: 0.5em; text-align: center; text-wrap: balance; hyphens: none; -webkit-hyphens: none; }
:where(td, th) p { text-indent: 0 !important; }
:where(td, th) > p:last-child { margin-block-end: 0 !important; }
:where(caption) p { text-indent: 0 !important; margin-block-end: 0 !important; }`;

/** Fallback quote style: browsers only indent a blockquote, which reads as a
 *  stray margin. A leading rule and softened text set it apart from body text.
 *  `:where()` keeps it at zero specificity so a book's own quote styling wins;
 *  colors derive from `currentColor`, so both themes work. The last paragraph
 *  drops its forced spacing so the rule ends with the text. */
const BLOCKQUOTE_CSS = `:where(blockquote) { margin-block: 1em; margin-inline: 1em 0; padding-inline: 1em 0; border-inline-start: 3px solid color-mix(in srgb, currentColor 20%, transparent); color: color-mix(in srgb, currentColor 80%, transparent); }
:where(blockquote > footer, blockquote > cite) { display: block; margin-block-start: 0.5em; font-size: 0.9em; font-style: normal; text-align: end; color: color-mix(in srgb, currentColor 72%, transparent); }
:where(blockquote > footer) p { text-indent: 0 !important; margin-block-end: 0 !important; }
blockquote > p:last-child { margin-block-end: 0 !important; }`;

/** Minimalist editorial styling for figures, figure titles (图题), and figure
 *  notes (图注). Aesthetic defaults stay in `:where()` (zero specificity) so a
 *  book's own styling wins, while defensive rules clear our forced `p`
 *  `text-indent` / `margin-block-end` so images and captions never shift off
 *  center or tear apart across pages. `rem` sizing prevents nested shrinkage. */
function figureCss(paragraphSpacing: number): string {
  const trailingMargin = Math.max(1.25, paragraphSpacing);
  return `:where(figure, [data-litera-figure="block"]) { margin-block: 1.35em; margin-inline: auto; padding: 0; text-align: center; break-inside: avoid; page-break-inside: avoid; }
:where([data-litera-figure="media"]) { margin-block: 1.25em; text-align: center; break-inside: avoid; page-break-inside: avoid; }
:where(figure, [data-litera-figure="block"]) :where([data-litera-figure="media"]) { margin-block: 0; }
:where([data-litera-figure="plate"]) { text-align: center; }
:where(figure, [data-litera-figure="block"], [data-litera-figure="media"]) :where(img, svg) { vertical-align: bottom; border-radius: 3px; }
:where(img[data-litera-figure-keep-next], svg[data-litera-figure-keep-next]) { display: block; margin-inline: auto; }
:where(figcaption, [data-litera-figure="caption"]) { font-size: 0.92rem; line-height: 1.55; letter-spacing: 0.01em; color: color-mix(in srgb, currentColor 86%, transparent); text-align: center; text-wrap: balance; max-width: 38em; margin-inline: auto; hyphens: none; -webkit-hyphens: none; }
:where(figure > figcaption:not([data-litera-figure-pos="above"])) { margin-block-start: 0.55em; }
:where([data-litera-figure="caption"][data-litera-figure-pos="above"]) { margin-block-start: 1.25em; }
:where(figure, [data-litera-figure="block"]) :where([data-litera-figure-pos="above"]) { margin-block-start: 0; }
:where([data-litera-figure="note"]) { font-size: 0.88rem; line-height: 1.52; letter-spacing: 0.01em; color: color-mix(in srgb, currentColor 76%, transparent); text-align: center; text-wrap: pretty; max-width: 38em; margin-inline: auto; hyphens: none; -webkit-hyphens: none; }
:where(figcaption) :where([data-litera-figure="note"]) { color: color-mix(in srgb, currentColor 88%, transparent); }
:where(figure, figcaption, [data-litera-figure="block"]) p, [data-litera-figure="media"], [data-litera-figure="plate"], [data-litera-figure="caption"], [data-litera-figure="note"] { text-indent: 0 !important; }
:is([data-litera-figure="media"], [data-litera-figure="caption"], [data-litera-figure="note"]):not([data-litera-figure-keep-next]) { margin-block-end: ${trailingMargin}em !important; }
:where(figure, [data-litera-figure="block"]) > [data-litera-figure="media"]:not([data-litera-figure-keep-next]), :where(figure, figcaption, [data-litera-figure="block"]) > :is(p, div, [data-litera-figure="caption"], [data-litera-figure="note"]):last-child { margin-block-end: 0 !important; }
[data-litera-figure-keep-next] { margin-block-end: 0.45em !important; break-after: avoid; page-break-after: avoid; }
:where([data-litera-figure="caption"], [data-litera-figure="note"])[data-litera-figure-keep-next]:not([data-litera-figure-pos="above"]), :where(figcaption) > p[data-litera-figure-keep-next] { margin-block-end: 0.25em !important; }
:where([data-litera-figure-follows]) { margin-block-start: 0; }`;
}

/**
 * Combine font + typography + theme into a single CSS string for `view.renderer.setStyles`.
 * `fontFaces` declares imported fonts, which the book's own documents can't see otherwise.
 */
export function generateStylesCss(state: ReaderStyleState, fontFaces = ""): string {
  let fontCss = `html, body { font-family: ${cssFontFamily(state.fontFamily)}; font-size: ${state.fontSize}px !important; font-weight: ${state.fontWeight} !important; line-height: ${state.lineHeight}; letter-spacing: ${state.letterSpacing}em; max-width: ${state.contentWidth}em; margin-inline: auto; padding-inline: ${state.pagePadding}rem; text-align: ${state.textAlign}; }
p { margin-block-end: ${state.paragraphSpacing}em !important; text-indent: ${state.firstLineIndent}em !important; }
:where(p) { margin-block-start: 0; }
${microTypographyCss(state.textAlign)}
${ALIGN_CSS}
${SUP_SUB_CSS}
${HEADING_CSS}
${LIST_CSS}
${CODE_CSS}
${TABLE_CSS}
${BLOCKQUOTE_CSS}
${BOX_CSS}
${FOOTNOTE_CSS}
${figureCss(state.paragraphSpacing)}
${IMAGE_CURSOR_CSS}`;
  if (state.overrideFont) {
    fontCss += `\nhtml, body, p, div, span, li, blockquote, aside, dt, dd, td, th, a, figcaption, caption, h1, h2, h3, h4, h5, h6 { font-family: ${cssFontFamily(state.fontFamily)} !important; }
code, kbd, pre, samp { font-family: monospace !important; }`;
  }
  if (state.overrideLayout) {
    const boxLineHeight = Math.max(1.4, Number((state.lineHeight - 0.1).toFixed(2)));
    fontCss += `\nhtml, body, p, div, li, blockquote, aside, dd { font-size: ${state.fontSize}px !important; line-height: ${state.lineHeight} !important; letter-spacing: ${state.letterSpacing}em !important; text-align: ${state.textAlign} !important; }
p:not([data-litera-figure="media"], [data-litera-figure="caption"][data-litera-figure-pos="above"], [data-litera-note-first]) { margin-block-start: 0 !important; }
:is(h1, h2, h3, h4, h5, h6) :is(p, div) { font-size: inherit !important; line-height: inherit !important; letter-spacing: inherit !important; text-align: inherit !important; }
:is(${BOX_SELECTOR}) { font-size: 0.94rem !important; line-height: ${boxLineHeight} !important; }
:where(${BOX_SELECTOR}) :is(p, div, li, dd) { font-size: inherit !important; line-height: inherit !important; }
[data-litera-box="title"] { font-size: 1rem !important; line-height: 1.4 !important; text-align: start !important; }
[data-litera-box="title"] :is(p, div) { font-size: inherit !important; line-height: inherit !important; text-align: inherit !important; }
blockquote { font-size: 0.95rem !important; }
:where(blockquote) :is(p, div) { font-size: inherit !important; }
blockquote > :is(footer, cite) { font-size: 0.88rem !important; line-height: 1.5 !important; text-align: end !important; }
blockquote > footer :is(p, div) { font-size: inherit !important; line-height: inherit !important; text-align: inherit !important; }
:is(${FOOTNOTE_SECTION_SELECTOR}, ${FOOTNOTE_ITEM_SELECTOR}) { font-size: 0.92rem !important; line-height: 1.6 !important; letter-spacing: 0.01em !important; }
:where(${FOOTNOTE_SECTION_SELECTOR}, ${FOOTNOTE_ITEM_SELECTOR}) :is(p, div, li, dd) { font-size: inherit !important; line-height: inherit !important; letter-spacing: inherit !important; }
:is(td, th) { font-size: 0.9rem !important; line-height: 1.5 !important; letter-spacing: 0 !important; text-align: start !important; }
:is(td, th) :is(p, div) { font-size: inherit !important; line-height: inherit !important; letter-spacing: inherit !important; text-align: inherit !important; }
pre { font-size: 0.88em !important; line-height: 1.5 !important; letter-spacing: 0 !important; text-align: start !important; }
pre :is(p, div) { font-size: inherit !important; line-height: inherit !important; letter-spacing: inherit !important; text-align: inherit !important; }
figure, [data-litera-figure="block"], [data-litera-figure="media"], [data-litera-figure="plate"] { text-align: center !important; }
figcaption, figcaption p, table caption, [data-litera-figure="caption"] { font-size: 0.92rem !important; line-height: 1.55 !important; letter-spacing: 0.01em !important; text-align: center !important; }
[data-litera-figure="note"] { font-size: 0.88rem !important; line-height: 1.52 !important; letter-spacing: 0.01em !important; text-align: center !important; }
[align="center"], [data-litera-align="center"] { text-align: center !important; }
[align="right"], [data-litera-align="right"] { text-align: right !important; }`;
  }
  // `@namespace` must come first in the sheet for `[epub|type]` to work.
  const noteref = noterefCss(state.theme === "dark" ? NOTEREF_ACCENT_DARK : NOTEREF_ACCENT_LIGHT);
  const themeCss = THEME_CSS[state.theme] ?? "";
  const faces = fontFaces ? `${fontFaces}\n` : "";
  return themeCss
    ? `${EPUB_NAMESPACE}${faces}${fontCss}\n${noteref}\n${themeCss}`
    : `${EPUB_NAMESPACE}${faces}${fontCss}\n${noteref}`;
}

/**
 * Compact overlay for the footnote popup inner view. Append after
 * `generateStylesCss` so `!important` rules beat page padding, max-width,
 * first-line indent, section top dividers, and the theme page background.
 */
export function footnotePopupCss(): string {
  return `html, body { background: transparent !important; min-height: 0 !important; height: auto !important; max-width: none !important; margin-inline: 0 !important; padding: 0.75rem !important; }
p { margin-block-start: 0 !important; text-indent: 0 !important; margin-block-end: 0.5em !important; }
:is(${FOOTNOTE_SECTION_SELECTOR}, [data-litera-note-first]) { margin-block-start: 0 !important; padding-block-start: 0 !important; border-block-start: none !important; }`;
}
