/**
 * Stabilize foliate-paginator Range anchors for media-only pages (such as EPUB covers
 * and full-page illustrations).
 *
 * Foliate's `getVisibleRange` creates `Range(wrapper, 0, media, 0)` when a page has
 * nested elements without text (e.g. `<div><img/></div>` or `<svg><image/></svg>`).
 * Because `startContainer !== endContainer`, the range is not collapsed, so foliate's
 * `uncollapse()` leaves it untouched; yet `range.getClientRects()` is empty because
 * the range ends at offset 0 *inside* the media element rather than enclosing it.
 * When `#scrollToAnchor` sees zero rects it silently returns, leaving `#container`
 * stuck at a stale `scrollLeft` across column-count changes or resizes.
 */

const ELEMENT_NODE = 1;
const SVG_NS = "http://www.w3.org/2000/svg";

type RectLike = { width: number; height: number };

interface RangeLike {
  collapsed: boolean;
  startContainer: Node;
  startOffset: number;
  endContainer: Node;
  endOffset: number;
  getClientRects?: () => ArrayLike<RectLike>;
}

function isRangeLike(value: unknown): value is RangeLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "collapsed" in value &&
    "startContainer" in value &&
    "endContainer" in value &&
    typeof (value as RangeLike).getClientRects === "function"
  );
}

function hasPositiveRect(
  target: { getClientRects?: () => ArrayLike<RectLike> } | null | undefined,
): boolean {
  const rects = target?.getClientRects?.();
  if (!rects || rects.length === 0) return false;
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i];
    if (rect && rect.width > 0 && rect.height > 0) return true;
  }
  return false;
}

function hasAnyRect(
  target: { getClientRects?: () => ArrayLike<RectLike> } | null | undefined,
): boolean {
  const rects = target?.getClientRects?.();
  return Boolean(rects && rects.length > 0);
}

function ownerDocumentOf(node: Node): Document | null {
  return node.nodeType === 9 ? (node as Document) : node.ownerDocument;
}

function elementChain(node: Node, body: Element | null): Element[] {
  const list: Element[] = [];
  let current: Node | null = node.nodeType === ELEMENT_NODE ? node : node.parentNode;
  while (current && current.nodeType === ELEMENT_NODE) {
    const el = current as Element;
    list.push(el);
    if (el === body) break;
    current = el.parentNode;
  }
  return list;
}

function preferredStructuralElement(range: RangeLike): Element | null {
  if (range.startContainer.nodeType !== ELEMENT_NODE || range.endContainer.nodeType !== ELEMENT_NODE) {
    return null;
  }
  if (range.endOffset !== 0) return null;
  const endEl = range.endContainer as Element;
  // Inner SVG graphics (e.g. `<image>` inside `<svg>`) may report empty client
  // rects in WebKit; anchor to the enclosing `<svg>` box when available.
  if (endEl.namespaceURI === SVG_NS && endEl.localName !== "svg") {
    const svg = endEl.closest?.("svg");
    if (svg) return svg;
  }
  return endEl;
}

/**
 * If `anchor` is a non-collapsed `Range` with empty `getClientRects()`, return a
 * replacement anchor (a `Range` selecting the target element if that yields a
 * positive rect, otherwise the `Element` itself). Returns `null` when `anchor`
 * already has rects, is collapsed, or is not a `Range`.
 */
export function stabilizeReaderAnchor(anchor: unknown): Range | Element | null {
  if (!isRangeLike(anchor)) return null;
  if (anchor.collapsed) return null;
  if (hasAnyRect(anchor)) return null;

  const doc = ownerDocumentOf(anchor.endContainer) ?? ownerDocumentOf(anchor.startContainer);
  const body = doc?.body ?? null;

  const seen = new Set<Element>();
  const candidates: Element[] = [];
  for (const el of [
    ...elementChain(anchor.endContainer, body),
    ...elementChain(anchor.startContainer, body),
  ]) {
    if (!seen.has(el)) {
      seen.add(el);
      candidates.push(el);
    }
  }

  let fallbackEl =
    candidates.find((el) => hasPositiveRect(el)) ??
    candidates.find((el) => hasAnyRect(el)) ??
    null;

  // When nothing has layout rects yet (e.g. hidden container or jsdom), only repair
  // the exact element-to-element boundary shape produced for media-only pages so
  // text ranges are never altered.
  if (!fallbackEl) {
    fallbackEl = preferredStructuralElement(anchor);
  }
  if (!fallbackEl) return null;

  if (doc && fallbackEl.parentNode) {
    try {
      const selected = doc.createRange();
      selected.selectNode(fallbackEl);
      if (hasPositiveRect(selected) || !hasAnyRect(fallbackEl)) {
        return selected;
      }
    } catch {
      // Fall through to the element itself.
    }
  }

  return fallbackEl;
}

/**
 * Wrap a foliate `resolveNavigation` result so its `anchor(doc)` callback never
 * hands a rectless non-collapsed `Range` to the paginator.
 */
export function wrapResolvedNavigation<T>(resolved: T): T {
  if (!resolved || typeof resolved !== "object") return resolved;
  if (typeof (resolved as { then?: unknown }).then === "function") {
    return Promise.resolve(resolved).then((value) => wrapResolvedNavigation(value)) as T;
  }
  const nav = resolved as { anchor?: unknown };
  if (typeof nav.anchor !== "function") return resolved;
  const originalAnchor = nav.anchor as (doc: Document) => unknown;
  return {
    ...nav,
    anchor: (doc: Document) => {
      const raw = originalAnchor(doc);
      return stabilizeReaderAnchor(raw) ?? raw;
    },
  } as T;
}
