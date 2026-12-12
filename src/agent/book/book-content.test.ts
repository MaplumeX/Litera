import { afterEach, describe, expect, it, vi } from "vitest";
import { BookWorkerClient, chapterAside, formatBookSnapshot, type BookTocEntry } from "./book-content";

const OriginalWorker = globalThis.Worker;
afterEach(() => { globalThis.Worker = OriginalWorker; });

const entry = (fields: Partial<BookTocEntry> & Pick<BookTocEntry, "index" | "label">): BookTocEntry => ({
  ancestors: [],
  depth: 0,
  hrefs: [],
  chars: 10,
  parts: 1,
  ...fields,
});

describe("BookWorkerClient lifecycle", () => {
  it("terminates the previous worker on superseding open", async () => {
    const terminate = vi.fn();
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: null = null;
      postMessage(message: { id: string }) {
        queueMicrotask(() => this.onmessage?.({ data: { id: message.id, result: null } } as MessageEvent));
      }
      terminate() { terminate(); }
    }
    globalThis.Worker = FakeWorker as never;
    const client = new BookWorkerClient();
    await client.open("a", new ArrayBuffer(1));
    await client.open("b", new ArrayBuffer(1));
    expect(terminate).toHaveBeenCalledTimes(1);
    client.close();
  });

  it("rejects pending work when the active book is closed", async () => {
    class HangingWorker {
      onmessage = null;
      onerror = null;
      postMessage() {}
      terminate() {}
    }
    globalThis.Worker = HangingWorker as never;
    const client = new BookWorkerClient();
    const opening = client.open("a", new ArrayBuffer(1));
    client.close();
    await expect(opening).rejects.toThrow("电子书上下文已切换");
  });
});

describe("book prompt projection", () => {
  it("resolves reader hrefs internally and never exposes them in the chapter aside", () => {
    const toc = [entry({ index: 2, label: "Three", hrefs: ["OPS/text/three.xhtml"] })];
    const aside = chapterAside(toc, "text/three.xhtml#part");
    expect(aside).toBe("Current chapter: Three (chapterIndex 2)");
    expect(aside).not.toContain("xhtml");
  });

  it("prefers an exact file+fragment match over a file-only match (AC5)", () => {
    const toc = [
      entry({ index: 0, label: "第一章", hrefs: ["OPS/text/vol1.xhtml#ch1"] }),
      entry({ index: 1, label: "第二章", ancestors: ["第一卷 出走"], depth: 1, hrefs: ["OPS/text/vol1.xhtml#ch2"] }),
      entry({ index: 2, label: "第四章", hrefs: ["OPS/text/vol2.xhtml"] }),
    ];
    const aside = chapterAside(toc, "text/vol1.xhtml#ch2");
    expect(aside).toBe("Current chapter: 第一卷 出走 › 第二章 (chapterIndex 1)");
    // A bare section href falls back to file-only matching: first entry on that file.
    expect(chapterAside(toc, "text/vol1.xhtml")).toBe("Current chapter: 第一章 (chapterIndex 0)");
    expect(chapterAside(toc, "text/vol2.xhtml#unmatched")).toBe("Current chapter: 第四章 (chapterIndex 2)");
  });

  it("matches percent-encoded non-ASCII fragments against decoded TOC anchors", () => {
    const toc = [
      entry({ index: 0, label: "AAA", ancestors: ["第二章"], depth: 1, hrefs: ["OPS/text/ch2.xhtml#小结"] }),
      entry({ index: 1, label: "AAA", ancestors: ["第四章"], depth: 1, hrefs: ["OPS/text/ch4.xhtml#小结"] }),
    ];
    expect(chapterAside(toc, "text/ch4.xhtml#%E5%B0%8F%E7%BB%93")).toBe(
      "Current chapter: 第四章 › AAA (chapterIndex 1)",
    );
  });

  it("caps the persisted TOC snapshot and renders hierarchy indentation (AC6)", () => {
    const toc = [
      entry({ index: 0, label: "第一卷 出走" }),
      entry({ index: 1, label: "第一章 火车站", ancestors: ["第一卷 出走"], depth: 1 }),
    ];
    const snapshot = formatBookSnapshot({ title: "T", author: "A", language: "en", totalChapters: 2 }, toc);
    expect(snapshot).toContain("Table of Contents (2 of 2 entries)");
    expect(snapshot).toContain("[chapterIndex 0] 第一卷 出走");
    expect(snapshot).toContain("  [chapterIndex 1] 第一章 火车站");
    expect(snapshot).toContain("NOT the book's chapter number");
    expect(snapshot).not.toContain("1 [index 0]");
    expect(snapshot).not.toContain("xhtml");
  });

  it("emits collapsed ancestor headings in the TOC snapshot without duplicating shared parents", () => {
    const toc = [
      entry({ index: 0, label: "前言", depth: 0 }),
      entry({ index: 1, label: "第一节 背景", ancestors: ["第一部 理论", "第一章 起源"], depth: 2 }),
      entry({ index: 2, label: "第二节 演变", ancestors: ["第一部 理论", "第一章 起源"], depth: 2 }),
      entry({ index: 3, label: "第一节 早期", ancestors: ["第一部 理论", "第二章 发展"], depth: 2 }),
    ];
    const snapshot = formatBookSnapshot({ title: "T", author: "A", language: "zh", totalChapters: 4 }, toc);
    expect(snapshot).toContain("Table of Contents (4 of 4 entries)");
    expect(snapshot).toContain(
      [
        "[chapterIndex 0] 前言",
        "第一部 理论",
        "  第一章 起源",
        "    [chapterIndex 1] 第一节 背景",
        "    [chapterIndex 2] 第二节 演变",
        "  第二章 发展",
        "    [chapterIndex 3] 第一节 早期",
      ].join("\n"),
    );
  });

  it("marks multi-part chapters so the model can read every part in one turn", () => {
    const toc = [entry({ index: 0, label: "序" }), entry({ index: 1, label: "长章", parts: 3 })];
    const snapshot = formatBookSnapshot({ title: "T", author: "A", language: "en", totalChapters: 2 }, toc);
    expect(snapshot).toContain("[chapterIndex 0] 序\n");
    expect(snapshot).toContain("[chapterIndex 1] 长章 (3 parts)");
  });

  it("truncates deep TOCs and points to get_toc", () => {
    const toc = Array.from({ length: 250 }, (_, index) =>
      entry({ index, label: "", hrefs: [`${index}.xhtml`] }),
    );
    const snapshot = formatBookSnapshot({ title: "T", author: "A", language: "en", totalChapters: 250 }, toc);
    expect(snapshot).toContain("Table of Contents (200 of 250 entries)");
    expect(snapshot).toContain("[TOC truncated.");
    expect(snapshot).not.toContain("[chapterIndex 200]");
  });
});
