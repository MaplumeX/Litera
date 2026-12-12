/**
 * Inline Book image helpers. The assistant embeds an original image from the
 * open EPUB as `![caption](book-image:SRC)` (or by copying a `read_chapter`
 * placeholder `![alt](SRC)` verbatim); the UI resolves `SRC` lazily from the
 * EPUB archive so image bytes never enter the Session JSONL or Sync.
 */

export const BOOK_IMAGE_SCHEME = "book-image:";

const EXTERNAL_OR_ABSOLUTE_URI = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i;
const EXTERNAL_SCHEME_OR_FRAGMENT = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const MARKDOWN_IMAGE = /!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/g;
const CODE_SEGMENT = /(```[\s\S]*?```|`[^`\n]*`)/g;

/** True for Litera's internal `book-image:` Markdown image scheme. */
export function isBookImageHref(url: string | undefined): url is string {
  return typeof url === "string" && url.startsWith(BOOK_IMAGE_SCHEME);
}

/**
 * Resolve a Markdown `<img>` `src` to an EPUB package path when it refers to a
 * packaged Book image (`book-image:SRC`, or a bare relative path copied from a
 * `read_chapter` placeholder). Returns `null` for external/data/blob URLs or
 * empty targets.
 */
export function resolveBookImageSrc(src: string | undefined): string | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(BOOK_IMAGE_SCHEME)) {
    const inner = trimmed.slice(BOOK_IMAGE_SCHEME.length).trim();
    if (!inner || EXTERNAL_SCHEME_OR_FRAGMENT.test(inner)) return null;
    const normalized = inner.replace(/^\/+/, "");
    return normalized || null;
  }
  if (EXTERNAL_OR_ABSOLUTE_URI.test(trimmed)) return null;
  return trimmed;
}

/** Normalize an EPUB image path for deduplication across encoded/unencoded forms. */
export function canonicalBookImageSrc(src: string): string {
  const withoutFragment = src.split("#")[0]?.trim().replace(/^\/+/, "") ?? "";
  try {
    return decodeURIComponent(withoutFragment);
  } catch {
    return withoutFragment;
  }
}

/**
 * Collect canonical EPUB paths of all Book images embedded in `markdown`
 * (ignoring fenced and inline code). Used to avoid duplicating already-inlined
 * figures in a Guided step's top figure strip.
 */
export function extractBookImageSources(markdown: string): Set<string> {
  const sources = new Set<string>();
  if (!markdown) return sources;
  const segments = markdown.split(CODE_SEGMENT);
  for (let index = 0; index < segments.length; index += 2) {
    const segment = segments[index];
    if (!segment) continue;
    MARKDOWN_IMAGE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MARKDOWN_IMAGE.exec(segment)) !== null) {
      const resolved = resolveBookImageSrc(match[2]);
      if (resolved) sources.add(canonicalBookImageSrc(resolved));
    }
  }
  return sources;
}

/**
 * Clean internal Book image Markdown syntax for plain copy or external Markdown
 * export (where `book-image:` URLs cannot resolve). Preserves a readable
 * bracketed caption when meaningful, or drops empty placeholders cleanly.
 */
export function stripBookImages(text: string): string {
  if (!text) return text;
  let changed = false;
  const cleaned = text
    .split(CODE_SEGMENT)
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      return segment.replace(MARKDOWN_IMAGE, (full, alt: string, rawSrc: string) => {
        if (!resolveBookImageSrc(rawSrc)) return full;
        changed = true;
        const label = alt.trim();
        return label ? `[${label}]` : "";
      });
    })
    .join("");
  if (!changed) return text;
  return cleaned
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
