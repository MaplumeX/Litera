// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import * as CFI from "../foliate-js/epubcfi.js";
import { stabilizeReaderAnchor, wrapResolvedNavigation } from "./reader-anchor";

function rectList(...rects: Array<{ width: number; height: number }>): DOMRectList {
  const list = rects.map(
    (r) => ({ left: 0, top: 0, right: r.width, bottom: r.height, x: 0, y: 0, ...r }) as DOMRect,
  );
  return Object.assign(list, {
    item: (index: number) => list[index] ?? null,
  }) as unknown as DOMRectList;
}

function makeDoc(bodyHtml: string): Document {
  return new DOMParser().parseFromString(
    `<!DOCTYPE html><html><head></head><body>${bodyHtml}</body></html>`,
    "text/html",
  );
}

/** Reproduce foliate's `getVisibleRange` -> `CFI.fromRange` -> `CFI.toRange` round-trip. */
function roundTripCoverCfi(doc: Document): { cfi: string; range: Range } {
  const walker = doc.createTreeWalker(
    doc.body,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_CDATA_SECTION,
    {
      acceptNode(node) {
        if (node.nodeType === 1) return NodeFilter.FILTER_ACCEPT;
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      },
    },
  );
  const nodes: Node[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  const from = nodes[0] ?? doc.body;
  const to = nodes[nodes.length - 1] ?? from;
  const orig = doc.createRange();
  orig.setStart(from, 0);
  orig.setEnd(to, 0);
  const cfi = CFI.joinIndir(CFI.fake.fromIndex(0), CFI.fromRange(orig));
  const parsed = CFI.parse(cfi) as { parent?: unknown[][] } & unknown[][];
  (parsed.parent ?? parsed).shift();
  const range = CFI.toRange(doc, parsed);
  return { cfi, range };
}

describe("stabilizeReaderAnchor", () => {
  it("ignores non-ranges, collapsed ranges, and ranges that already have client rects", () => {
    const doc = makeDoc("<p>Hello world</p>");
    const p = doc.querySelector("p")!;
    const text = p.firstChild!;

    expect(stabilizeReaderAnchor(null)).toBeNull();
    expect(stabilizeReaderAnchor(0)).toBeNull();
    expect(stabilizeReaderAnchor(p)).toBeNull();

    const collapsed = doc.createRange();
    collapsed.setStart(p, 0);
    collapsed.setEnd(p, 0);
    expect(stabilizeReaderAnchor(collapsed)).toBeNull();

    const textRange = doc.createRange();
    textRange.setStart(text, 0);
    textRange.setEnd(text, 5);
    textRange.getClientRects = vi.fn(() => rectList({ width: 40, height: 16 }));
    expect(stabilizeReaderAnchor(textRange)).toBeNull();
  });

  it("does not alter text ranges when layout has no rects (hidden container)", () => {
    const doc = makeDoc("<p>Hello world</p>");
    const text = doc.querySelector("p")!.firstChild!;
    const range = doc.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 5);
    range.getClientRects = vi.fn(() => rectList());
    expect(stabilizeReaderAnchor(range)).toBeNull();
  });

  it("repairs cover Range(wrapper, 0, img, 0) from CFI round-trip to a selectable img anchor", () => {
    for (const html of [
      '<div><img src="cover.jpg"/></div>',
      '\n  <div>\n    <img src="cover.jpg"/>\n  </div>\n',
      '<p><img src="cover.jpg"/></p>',
    ]) {
      const doc = makeDoc(html);
      const img = doc.querySelector("img")!;
      img.getClientRects = vi.fn(() => rectList({ width: 420, height: 600 }));

      const { range } = roundTripCoverCfi(doc);
      expect(range.collapsed).toBe(false);
      range.getClientRects = vi.fn(() => rectList());

      // When doc.createRange().selectNode(img) yields a positive rect (Blink/Gecko),
      // stabilizeReaderAnchor returns a Range enclosing `img`.
      const origCreateRange = doc.createRange.bind(doc);
      vi.spyOn(doc, "createRange").mockImplementation(() => {
        const r = origCreateRange();
        r.getClientRects = vi.fn(() => rectList({ width: 420, height: 600 }));
        return r;
      });

      const fixed = stabilizeReaderAnchor(range);
      expect(fixed).not.toBeNull();
      expect((fixed as Range).startContainer).toBe(img.parentNode);
      expect((fixed as Range).endContainer).toBe(img.parentNode);
      expect((fixed as Range).getClientRects().length).toBe(1);
    }
  });

  it("falls back to the Element itself when selectNode(el) still returns empty rects", () => {
    const doc = makeDoc('<div><img src="cover.jpg"/></div>');
    const img = doc.querySelector("img")!;
    img.getClientRects = vi.fn(() => rectList({ width: 420, height: 600 }));

    const { range } = roundTripCoverCfi(doc);
    range.getClientRects = vi.fn(() => rectList());
    // In jsdom (and some WebKit SVG edge cases), newly created ranges return empty rects.
    const fixed = stabilizeReaderAnchor(range);
    expect(fixed).toBe(img);
  });

  it("walks up from SVG <image> to enclosing <svg> when <image> has no client rects", () => {
    const doc = makeDoc(
      '<div><svg viewBox="0 0 600 800"><image href="cover.jpg" width="600" height="800"/></svg></div>',
    );
    const svg = doc.querySelector("svg")!;
    const image = doc.querySelector("image")!;
    image.getClientRects = vi.fn(() => rectList());
    svg.getClientRects = vi.fn(() => rectList({ width: 450, height: 600 }));

    const { range } = roundTripCoverCfi(doc);
    range.getClientRects = vi.fn(() => rectList());

    const fixed = stabilizeReaderAnchor(range);
    expect(fixed).toBe(svg);
  });

  it("anchors to enclosing <svg> structurally when hidden (no rects on any node)", () => {
    const doc = makeDoc(
      '<div><svg viewBox="0 0 600 800"><image href="cover.jpg" width="600" height="800"/></svg></div>',
    );
    const svg = doc.querySelector("svg")!;
    const { range } = roundTripCoverCfi(doc);
    range.getClientRects = vi.fn(() => rectList());

    const fixed = stabilizeReaderAnchor(range);
    expect(fixed).not.toBeNull();
    // Selected range around <svg> in parent <div>.
    expect((fixed as Range).startContainer).toBe(svg.parentNode);
    expect((fixed as Range).cloneContents().firstChild?.nodeName.toLowerCase()).toBe("svg");
  });
});

describe("wrapResolvedNavigation", () => {
  it("passes through non-anchor results unchanged", () => {
    expect(wrapResolvedNavigation(undefined)).toBeUndefined();
    expect(wrapResolvedNavigation({ index: 0 })).toEqual({ index: 0 });
    expect(wrapResolvedNavigation({ index: 0, anchor: 0.5 })).toEqual({ index: 0, anchor: 0.5 });
  });

  it("stabilizes sync and async navigation anchor callbacks", async () => {
    const doc = makeDoc('<div><img src="cover.jpg"/></div>');
    const img = doc.querySelector("img")!;
    img.getClientRects = vi.fn(() => rectList({ width: 400, height: 600 }));

    const { range } = roundTripCoverCfi(doc);
    range.getClientRects = vi.fn(() => rectList());

    const syncWrapped = wrapResolvedNavigation({ index: 0, anchor: () => range });
    expect(syncWrapped.anchor(doc)).toBe(img);

    const asyncWrapped = await wrapResolvedNavigation(
      Promise.resolve({ index: 0, anchor: () => range }),
    );
    expect(asyncWrapped.anchor(doc)).toBe(img);
  });
});
