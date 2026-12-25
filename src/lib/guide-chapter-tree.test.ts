import { describe, expect, it } from "vitest";
import type { BookTocEntry } from "@/agent/book/book-content";
import type { GuideChapterRun, GuideStepNode } from "@/lib/guide-document";
import { buildGuideChapterTree } from "./guide-chapter-tree";

function makeStep(chapterIndex: number, chapterTitle: string, stepIndex = 0): GuideStepNode {
  return {
    stepIndex,
    id: `step-${chapterIndex}-${stepIndex}`,
    step: {
      from: { chapterIndex, chapterTitle, block: 0, totalBlocks: 5 },
      to: { chapterIndex, chapterTitle, block: 4, totalBlocks: 5 },
    },
    label: chapterTitle,
    chapterIndex,
    chapterTitle,
    endChapterIndex: chapterIndex,
    messageIndex: stepIndex * 2 + 1,
    explanation: "讲解正文",
    streaming: false,
    revisions: [{ id: "__original__", isOriginal: true }],
    activeRevisionId: "__original__",
    isLatestStep: false,
    sideThreads: [],
  };
}

function makeRun(
  id: string,
  chapterIndex: number,
  chapterTitle: string,
  opts?: { steps?: number; questions?: number; isReread?: boolean },
): GuideChapterRun {
  const stepCount = opts?.steps ?? 1;
  const questionCount = opts?.questions ?? 0;
  return {
    id,
    anchorEntryId: `anchor-${id}`,
    chapterIndex,
    chapterTitle,
    isReread: opts?.isReread ?? false,
    steps: Array.from({ length: stepCount }, (_, i) => makeStep(chapterIndex, chapterTitle, i)),
    sideThreads: Array.from({ length: questionCount }, (_, i) => ({
      id: `qa-${id}-${i}`,
      userMessageIndex: 100 + i,
      question: `问题 ${i + 1}`,
      answer: `回答 ${i + 1}`,
      streaming: false,
    })),
  };
}

function makeTocEntry(
  index: number,
  label: string,
  ancestors: string[] = [],
  depth = ancestors.length,
): BookTocEntry {
  return {
    index,
    label,
    ancestors,
    depth,
    hrefs: [`ch-${index}.xhtml`],
    chars: 1000,
    parts: 1,
    blocks: 5,
    partStarts: [0],
  };
}

describe("buildGuideChapterTree", () => {
  it("falls back to a flat list in first-seen order when bookToc is missing or flat", () => {
    const runs = [
      makeRun("r-2", 2, "第三章"),
      makeRun("r-0", 0, "第一章"),
    ];
    const withoutToc = buildGuideChapterTree(runs, "r-0");
    expect(withoutToc.hasHierarchy).toBe(false);
    expect(withoutToc.nodes.map((n) => n.label)).toEqual(["第三章", "第一章"]);
    expect(withoutToc.collapsibleKeys).toEqual([]);
    expect(withoutToc.activeBranchKeys).toEqual([]);

    const flatToc = [makeTocEntry(0, "第一章"), makeTocEntry(2, "第三章")];
    const withFlatToc = buildGuideChapterTree(runs, "r-0", flatToc);
    expect(withFlatToc.hasHierarchy).toBe(false);
    expect(withFlatToc.nodes.map((n) => n.label)).toEqual(["第三章", "第一章"]);
  });

  it("prunes unguided branches, sorts in book order, and reveals only the active branch", () => {
    const bookToc = [
      makeTocEntry(0, "前言"),
      makeTocEntry(1, "贡比涅停战协定", ["第一部 西线", "第一章 1940年夏"]),
      makeTocEntry(2, "未带读小节", ["第一部 西线", "第二章 空战"]),
      makeTocEntry(3, "迈向对苏战争", ["第二部 转向东方", "第三章 备战"]),
      makeTocEntry(4, "对苏战争的军事准备", ["第二部 转向东方", "第三章 备战"]),
      makeTocEntry(5, "巴巴罗萨指令", ["第二部 转向东方", "第四章 决断"]),
    ];
    const runs = [
      makeRun("r-3", 3, "迈向对苏战争"),
      makeRun("r-1", 1, "贡比涅停战协定"),
      makeRun("r-4", 4, "对苏战争的军事准备", { steps: 2, questions: 1 }),
      makeRun("r-5", 5, "巴巴罗萨指令"),
    ];

    const tree = buildGuideChapterTree(runs, "r-4", bookToc);

    expect(tree.hasHierarchy).toBe(true);
    // Unguided "前言" and "第二章 空战" are pruned; single-child pure folder chain in Part 1 is compacted.
    expect(tree.nodes).toHaveLength(2);
    expect(tree.nodes[0].label).toBe("第一部 西线 › 第一章 1940年夏");
    expect(tree.nodes[0].chapterCount).toBe(1);
    expect(tree.nodes[0].hasActive).toBe(false);

    // Part 2 has two guided sub-chapters ("第三章 备战" and "第四章 决断"), so both levels remain intact.
    const part2 = tree.nodes[1];
    expect(part2.label).toBe("第二部 转向东方");
    expect(part2.chapterCount).toBe(3);
    expect(part2.hasActive).toBe(true);
    expect(part2.hasLatest).toBe(true);
    expect(part2.children.map((c) => c.label)).toEqual(["第三章 备战", "第四章 决断"]);
    expect(part2.children[0].children.map((c) => c.label)).toEqual([
      "迈向对苏战争",
      "对苏战争的军事准备",
    ]);

    // Active branch keys expand Part 2 -> Chapter 3, leaving Part 1 and Chapter 4 collapsed.
    expect(tree.activeBranchKeys).toEqual([part2.key, part2.children[0].key]);
    expect(tree.ancestorsByChapter.get(4)).toEqual(["第二部 转向东方", "第三章 备战"]);
  });

  it("attaches guided parent chapter directly onto its folder node without duplicating it", () => {
    const bookToc = [
      makeTocEntry(0, "第一卷 出走", []),
      makeTocEntry(1, "第一节 车站", ["第一卷 出走"]),
      makeTocEntry(2, "第二节 列车", ["第一卷 出走"]),
    ];
    const runs = [
      makeRun("r-0", 0, "第一卷 出走"),
      makeRun("r-1", 1, "第一节 车站"),
    ];

    const tree = buildGuideChapterTree(runs, "r-0", bookToc);
    expect(tree.nodes).toHaveLength(1);
    expect(tree.nodes[0].label).toBe("第一卷 出走");
    expect(tree.nodes[0].chapter?.chapterIndex).toBe(0);
    expect(tree.nodes[0].children.map((c) => c.label)).toEqual(["第一节 车站"]);
    expect(tree.nodes[0].chapterCount).toBe(2);
    // Active guided parent expands itself so its children are visible.
    expect(tree.activeBranchKeys).toEqual([tree.nodes[0].key]);
  });

  it("folds repeated passes of the same chapter inside its hierarchical parent", () => {
    const bookToc = [
      makeTocEntry(0, "第一节", ["第一部"]),
      makeTocEntry(1, "第二节", ["第一部"]),
    ];
    const runs = [
      makeRun("r-0-1", 0, "第一节"),
      makeRun("r-1", 1, "第二节"),
      makeRun("r-0-2", 0, "第一节", { isReread: true }),
    ];

    const tree = buildGuideChapterTree(runs, "r-0-2", bookToc);
    expect(tree.nodes).toHaveLength(1);
    const sec1 = tree.nodes[0].children[0];
    expect(sec1.chapter?.passes).toHaveLength(2);
    expect(sec1.chapter?.latestPass.run.id).toBe("r-0-2");
    expect(sec1.chapter?.hasLatest).toBe(true);
    expect(sec1.hasActive).toBe(true);
  });
});
