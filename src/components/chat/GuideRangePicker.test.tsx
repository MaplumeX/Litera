// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuideOutline, GuideOutlineChapterBlocks } from "@/agent/runtime/guide";
import type { GuideStep } from "@/types/agent";
import { GuideRangePicker } from "./GuideRangePicker";

const block = (snippet: string, chars: number, heading = 0, kind?: "image" | "blank") => ({
  snippet,
  chars,
  heading,
  part: 0,
  ...(kind ? { kind } : {}),
});

const singleChapterOutline: GuideOutline = {
  chapters: [
    {
      chapterIndex: 2,
      chapterTitle: "第三章",
      ancestors: [],
      depth: 0,
      firstBlock: 3,
      lastBlock: 7,
      totalChars: 620,
      // Blocks 0 to 2: the chapter's title and two paragraphs.
      paragraphsBefore: 2,
      blocks: [
        block("甲段", 100),
        block("小节一", 10, 2),
        block("乙段", 200),
        block("小节二", 10, 2),
        block("丙段", 300),
      ],
    },
  ],
  more: null,
};

const multiChapterOutline: GuideOutline = {
  chapters: [
    {
      chapterIndex: 1,
      chapterTitle: "第二章 货币起源",
      ancestors: ["第一部 起源"],
      depth: 1,
      firstBlock: 2,
      lastBlock: 5,
      totalChars: 2_100,
      paragraphsBefore: 2,
      blocks: [
        block("起始段", 600),
        block("2.1 以物易物", 20, 2),
        block("交换段", 780),
        block("尾段", 700),
      ],
    },
    {
      chapterIndex: 2,
      chapterTitle: "第三章 信用扩张",
      ancestors: ["第一部 起源"],
      depth: 1,
      firstBlock: 0,
      lastBlock: 11,
      totalChars: 3_600,
      paragraphsBefore: 0,
    },
    {
      chapterIndex: 3,
      chapterTitle: "第四章 央行角色",
      ancestors: ["第一部 起源"],
      depth: 1,
      firstBlock: 0,
      lastBlock: 19,
      totalChars: 4_100,
      paragraphsBefore: 0,
    },
    {
      chapterIndex: 4,
      chapterTitle: "第五章 危机周期",
      ancestors: ["第二部 演化"],
      depth: 1,
      firstBlock: 0,
      lastBlock: 29,
      totalChars: 20_000,
      paragraphsBefore: 0,
    },
  ],
  more: null,
};

const step: GuideStep = {
  from: { chapterIndex: 2, chapterTitle: "第三章", block: 3 },
  to: { chapterIndex: 2, chapterTitle: "第三章", block: 5 },
  part: { index: 1, total: 3 },
};

const loadOutline = vi.fn(async () => singleChapterOutline);
const loadChapterBlocks = vi.fn(async (_chapterIndex: number): Promise<GuideOutlineChapterBlocks | null> => null);
const onPick = vi.fn();

function renderPicker(
  outlineLoader: () => Promise<GuideOutline> = loadOutline,
  chapterLoader: (chapterIndex: number) => Promise<GuideOutlineChapterBlocks | null> = loadChapterBlocks,
) {
  return render(
    <GuideRangePicker
      open
      onOpenChange={() => {}}
      step={step}
      loadOutline={outlineLoader}
      loadChapterBlocks={chapterLoader}
      onPick={onPick}
    />,
  );
}

const row = (view: ReturnType<typeof render>, text: string) => view.getByText(text).closest("button")!;

beforeEach(() => {
  loadOutline.mockReset().mockResolvedValue(singleChapterOutline);
  loadChapterBlocks.mockReset().mockResolvedValue(null);
  onPick.mockClear();
});
afterEach(cleanup);

describe("GuideRangePicker", () => {
  it("auto-expands a single remaining chapter, shows headings first, and drills into numbered paragraphs", async () => {
    const view = renderPicker();
    await view.findByText("小节一");
    expect(loadOutline).toHaveBeenCalledTimes(1);
    expect(
      view.getByText("从「第三章」第 3 段开始。点章节读到该章末，展开可选小节或段落。"),
    ).toBeTruthy();

    // Headings-first view hides individual paragraphs until requested.
    expect(view.queryByText("甲段")).toBeNull();
    const read = view.getByRole("button", { name: "带读" }) as HTMLButtonElement;
    expect(read.disabled).toBe(true);

    // Drill down to all paragraphs.
    fireEvent.click(view.getByRole("button", { name: "显示本章全部 3 段" }));
    expect(["甲段", "乙段", "丙段"].map((text) => row(view, text).textContent)).toEqual([
      "甲段3",
      "乙段4",
      "丙段5",
    ]);

    fireEvent.click(row(view, "乙段"));
    expect(view.getByText("读到：第三章（第 4 段），约 310 字")).toBeTruthy();
    fireEvent.click(read);
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 2, block: 5 });
  });

  it("leaves out headings that only repeat the chapter title", async () => {
    loadOutline.mockResolvedValueOnce({
      chapters: [
        {
          chapterIndex: 0,
          chapterTitle: "第一章 火车站",
          ancestors: [],
          depth: 0,
          firstBlock: 0,
          lastBlock: 4,
          totalChars: 213,
          paragraphsBefore: 0,
          blocks: [
            block("第一章", 3, 1),
            block("火车站", 3, 2),
            block("甲段", 100),
            block("第一章　火车站", 7, 2),
            block("乙段", 100),
          ],
        },
      ],
      more: null,
    });
    const view = renderPicker();
    await view.findByText("甲段");
    expect(view.queryByText("第一章")).toBeNull();
    expect(view.queryByText("火车站")).toBeNull();
    expect(view.queryByText("第一章　火车站")).toBeNull();
  });

  it("reads to the end of a section when its heading is picked", async () => {
    const view = renderPicker();
    fireEvent.click(row(view, await view.findByText("小节一").then((node) => node.textContent!)));
    expect(view.getByText("读到：第三章（第 4 段），约 310 字")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "带读" }));
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 2, block: 5 });
  });

  it("reads to the end of a chapter when its chapter row is picked", async () => {
    const view = renderPicker();
    await view.findByText("小节一");
    fireEvent.click(view.getByTestId("guide-range-chapter-2"));
    expect(view.getByText("读完「第三章」")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "带读" }));
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 2, block: 7 });
  });

  it("lists all remaining chapters collapsed by default so multi-chapter selection takes one tap", async () => {
    loadOutline.mockResolvedValueOnce(multiChapterOutline);
    const view = renderPicker();
    await view.findByText("第二章 货币起源");
    // All later chapters appear immediately without pagination, and paragraphs stay collapsed.
    expect(view.getByText("第三章 信用扩张")).toBeTruthy();
    expect(view.getByText("第四章 央行角色")).toBeTruthy();
    expect(view.getByText("第五章 危机周期")).toBeTruthy();
    expect(view.queryByText("起始段")).toBeNull();
    expect(view.queryByRole("button", { name: "显示后面的章节" })).toBeNull();

    // Tap Chapter 4 directly to select Chapters 2–4 in one click without loading Chapter 3/4 blocks.
    fireEvent.click(view.getByTestId("guide-range-chapter-3"));
    expect(loadChapterBlocks).not.toHaveBeenCalled();
    expect(view.getByText("第二章 货币起源 → 第四章 央行角色（章末）")).toBeTruthy();
    expect(view.getByText("共 3 章")).toBeTruthy();
    expect(view.getByText("约 9,800 字")).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "带读（3 章）" }));
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 3, block: 19 });
  });

  it("supports quick presets, ancestor group selection, and long-step warning", async () => {
    loadOutline.mockResolvedValueOnce(multiChapterOutline);
    const view = renderPicker();
    await view.findByText("第二章 货币起源");

    // Smart preset picks 3 chapters within the 12k comfort threshold.
    fireEvent.click(view.getByRole("button", { name: /连读 3 章/ }));
    expect(view.getByText("共 3 章")).toBeTruthy();

    // Clicking the group header "第二部 演化" selects through Chapter 5 and warns about length (> 24k).
    fireEvent.click(view.getByRole("button", { name: /第二部 演化/ }));
    expect(view.getByText("共 4 章")).toBeTruthy();
    expect(view.getByText("这一步约 29,800 字，比平时长不少，讲解可能会比较概括。")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "带读（4 章）" }));
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 4, block: 29 });
  });

  it("lazily loads blocks when expanding a later chapter and lets the reader stop mid-chapter", async () => {
    loadOutline.mockResolvedValueOnce(multiChapterOutline);
    loadChapterBlocks.mockResolvedValueOnce({
      chapterIndex: 3,
      firstBlock: 0,
      paragraphsBefore: 0,
      totalChars: 4_100,
      blocks: [
        block("4.1 最后贷款人", 10, 2),
        block("央行第一段", 1_500),
        block("4.2 利率走廊", 10, 2),
        block("央行第二段", 2_580),
      ],
    });
    const view = renderPicker();
    await view.findByText("第四章 央行角色");

    fireEvent.click(view.getByTestId("guide-range-expand-3"));
    await waitFor(() => expect(loadChapterBlocks).toHaveBeenCalledWith(3));
    const sectionBtn = row(view, await view.findByText("4.1 最后贷款人").then((n) => n.textContent!));
    fireEvent.click(sectionBtn);

    // Total chars: Ch2 (2100) + Ch3 (3600) + Ch4 section 4.1 (10 + 1500) = 7210
    expect(view.getByText("第二章 货币起源 → 第四章 央行角色（第 1 段）")).toBeTruthy();
    expect(view.getByText("约 7,210 字")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "带读（3 章）" }));
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 3, block: 1 });
  });

  it("shows a chapter filter input for long books while keeping full range char totals", async () => {
    const manyChapters: GuideOutline = {
      chapters: Array.from({ length: 12 }, (_, idx) => ({
        chapterIndex: idx,
        chapterTitle: idx === 7 ? "第八章 关键转折" : `第${idx + 1}章`,
        ancestors: [],
        depth: 0,
        firstBlock: 0,
        lastBlock: 4,
        totalChars: 1_000,
        paragraphsBefore: 0,
      })),
      more: null,
    };
    loadOutline.mockResolvedValueOnce(manyChapters);
    const view = renderPicker();
    const input = await view.findByPlaceholderText("筛选章节…");

    fireEvent.change(input, { target: { value: "转折" } });
    expect(view.getByText("第八章 关键转折")).toBeTruthy();
    expect(view.queryByText("第1章")).toBeNull();

    // Selecting Chapter 8 still covers Chapters 1..8 (8 chapters, 8,000 chars).
    fireEvent.click(view.getByTestId("guide-range-chapter-7"));
    expect(view.getByText("共 8 章")).toBeTruthy();
    expect(view.getByText("约 8,000 字")).toBeTruthy();
  });

  it("shows images by their alt text, hides blank blocks and a heading that repeats the chapter title", async () => {
    const outline: GuideOutline = {
      chapters: [
        {
          chapterIndex: 6,
          chapterTitle: "第一节 政府治理的特点",
          ancestors: [],
          depth: 0,
          firstBlock: 0,
          lastBlock: 5,
          totalChars: 433,
          paragraphsBefore: 0,
          blocks: [
            block("第一节 政府治理的特点", 14, 2),
            block("图1-1 描绘了", 300),
            block("", 34, 0, "image"),
            block("行政区划图", 34, 0, "image"),
            block("", 1, 0, "blank"),
            block("尾段", 50),
          ],
        },
      ],
      more: null,
    };
    const view = renderPicker(async () => outline);
    await view.findByText("图1-1 描绘了");
    expect(view.getAllByText("第一节 政府治理的特点")).toHaveLength(1);
    expect(view.getByText("〔图片〕")).toBeTruthy();
    expect(view.getByText("〔图片〕行政区划图")).toBeTruthy();
    expect(view.getAllByRole("listitem")).toHaveLength(4);
    // Images take no paragraph number.
    expect(view.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "图1-1 描绘了1",
      "〔图片〕",
      "〔图片〕行政区划图",
      "尾段2",
    ]);
    fireEvent.click(row(view, "尾段"));
    expect(view.getByText("读完「第一节 政府治理的特点」")).toBeTruthy();
    expect(view.getByText("约 433 字")).toBeTruthy();
  });

  it("nests a parent chapter's opening prose under its group header instead of repeating the title before it", async () => {
    const parentLeadOutline: GuideOutline = {
      chapters: [
        {
          chapterIndex: 10,
          chapterTitle: "转入阵地战",
          ancestors: [],
          depth: 0,
          firstBlock: 0,
          lastBlock: 2,
          totalChars: 2_600,
          paragraphsBefore: 0,
          blocks: [
            block("转入阵地战", 5, 1),
            block("导言第一段", 1_200),
            block("导言第二段", 1_395),
          ],
        },
        {
          chapterIndex: 11,
          chapterTitle: "例一：梅扎河地段的第6步兵师",
          ancestors: ["转入阵地战"],
          depth: 1,
          firstBlock: 0,
          lastBlock: 14,
          totalChars: 13_000,
          paragraphsBefore: 0,
        },
        {
          chapterIndex: 12,
          chapterTitle: "例二：叶利尼亚突出部的第 46 装甲军",
          ancestors: ["转入阵地战"],
          depth: 1,
          firstBlock: 0,
          lastBlock: 19,
          totalChars: 11_000,
          paragraphsBefore: 0,
        },
        {
          chapterIndex: 13,
          chapterTitle: "例三：斯摩棱斯克防线",
          ancestors: ["转入阵地战"],
          depth: 1,
          firstBlock: 0,
          lastBlock: 9,
          totalChars: 8_000,
          paragraphsBefore: 0,
        },
      ],
      more: null,
    };

    loadOutline.mockResolvedValueOnce(parentLeadOutline);
    const view = renderPicker();
    await view.findByText("例一：梅扎河地段的第6步兵师");

    // "转入阵地战" renders once as the group header above "开篇正文", never duplicated as a row above it.
    expect(view.getAllByText("转入阵地战")).toHaveLength(1);
    const groupBtn = view.getByRole("button", { name: /^转入阵地战.*读完本部分$/ });
    const openingBtn = view.getByTestId("guide-range-chapter-10");
    const firstChildBtn = view.getByTestId("guide-range-chapter-11");

    expect(openingBtn.textContent).toContain("开篇正文");
    expect(openingBtn.textContent).toContain("2.6k 字");
    // Group header appears before opening prose in document order.
    expect(groupBtn.compareDocumentPosition(openingBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(openingBtn.compareDocumentPosition(firstChildBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Opening prose aligns at the same indentation as its sibling child sections.
    expect((openingBtn.parentElement!.parentElement as HTMLElement).style.paddingLeft).toBe("12px");
    expect((firstChildBtn.parentElement!.parentElement as HTMLElement).style.paddingLeft).toBe("12px");

    // Quick presets reflect the opening and full parent group cleanly.
    expect(view.getByRole("button", { name: /读完开篇/ })).toBeTruthy();
    expect(view.getByRole("button", { name: /读完「转入阵地战」/ })).toBeTruthy();

    // Selecting the opening row stops before 例一 and labels the selection clearly.
    fireEvent.click(openingBtn);
    expect(view.getByText("读完「转入阵地战 · 开篇正文」")).toBeTruthy();
    expect(view.getByText("约 2,600 字")).toBeTruthy();

    // Expanding the opening row still strips the heading repeating "转入阵地战".
    fireEvent.click(view.getByTestId("guide-range-expand-10"));
    expect(view.getByText("导言第一段")).toBeTruthy();
    expect(view.getAllByText("转入阵地战")).toHaveLength(1);

    // Selecting the group header picks through the last child (例三), including the opening prose.
    fireEvent.click(groupBtn);
    expect(view.getByText("共 4 章")).toBeTruthy();
    expect(view.getByText("约 34,600 字")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "带读（4 章）" }));
    expect(onPick).toHaveBeenCalledWith({ chapterIndex: 13, block: 9 });
  });

  it("handles nested multi-level parent leads and search breadcrumbs cleanly", async () => {
    const nestedLeadOutline: GuideOutline = {
      chapters: [
        {
          chapterIndex: 0,
          chapterTitle: "第一部",
          ancestors: [],
          depth: 0,
          firstBlock: 0,
          lastBlock: 2,
          totalChars: 1_000,
          paragraphsBefore: 0,
          blocks: [block("部导言", 1_000)],
        },
        {
          chapterIndex: 1,
          chapterTitle: "第三章",
          ancestors: ["第一部"],
          depth: 1,
          firstBlock: 0,
          lastBlock: 2,
          totalChars: 2_000,
          paragraphsBefore: 0,
        },
        {
          chapterIndex: 2,
          chapterTitle: "第一节",
          ancestors: ["第一部", "第三章"],
          depth: 2,
          firstBlock: 0,
          lastBlock: 4,
          totalChars: 4_000,
          paragraphsBefore: 0,
        },
        ...Array.from({ length: 7 }, (_, i) => ({
          chapterIndex: 3 + i,
          chapterTitle: `第${i + 2}节`,
          ancestors: ["第一部", "第三章"],
          depth: 2,
          firstBlock: 0,
          lastBlock: 4,
          totalChars: 1_000,
          paragraphsBefore: 0,
        })),
      ],
      more: null,
    };

    loadOutline.mockResolvedValueOnce(nestedLeadOutline);
    const view = renderPicker();
    await view.findByText("第一节");

    // Both parent titles render once as group headers, nested before their opening rows.
    expect(view.getAllByText("第一部")).toHaveLength(1);
    expect(view.getAllByText("第三章")).toHaveLength(1);
    expect(view.getAllByText("开篇正文")).toHaveLength(2);

    const partLeadRow = view.getByTestId("guide-range-chapter-0").parentElement!.parentElement as HTMLElement;
    const chapterLeadRow = view.getByTestId("guide-range-chapter-1").parentElement!.parentElement as HTMLElement;
    const sectionRow = view.getByTestId("guide-range-chapter-2").parentElement!.parentElement as HTMLElement;
    expect(partLeadRow.style.paddingLeft).toBe("12px");
    expect(chapterLeadRow.style.paddingLeft).toBe("24px");
    expect(sectionRow.style.paddingLeft).toBe("24px");

    // In search mode, filtering by "第三章" shows its breadcrumb above "开篇正文".
    const input = view.getByPlaceholderText("筛选章节…");
    fireEvent.change(input, { target: { value: "第三章" } });
    const chapterLeadBtn = view.getByTestId("guide-range-chapter-1");
    expect(chapterLeadBtn.textContent).toContain("第一部 › 第三章");
    expect(chapterLeadBtn.textContent).toContain("开篇正文");
  });
});
