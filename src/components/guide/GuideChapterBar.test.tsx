// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BookTocEntry } from "@/agent/book/book-content";
import type { GuideChapterRun, GuideDocument, GuideStepNode } from "@/lib/guide-document";
import { GuideChapterBar } from "./GuideChapterBar";

afterEach(cleanup);

function makeStep(
  chapterIndex: number,
  chapterTitle: string,
  stepIndex: number,
  explanation = "带读讲解内容",
): GuideStepNode {
  return {
    stepIndex,
    id: `step-${chapterIndex}-${stepIndex}`,
    step: {
      from: { chapterIndex, chapterTitle, block: 0, totalBlocks: 4 },
      to: { chapterIndex, chapterTitle, block: 3, totalBlocks: 4 },
    },
    label: chapterTitle,
    chapterIndex,
    chapterTitle,
    endChapterIndex: chapterIndex,
    messageIndex: stepIndex * 2 + 1,
    explanation,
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
  opts?: { steps?: number; questions?: number; explanation?: string },
): GuideChapterRun {
  const stepCount = opts?.steps ?? 1;
  const questionCount = opts?.questions ?? 0;
  return {
    id,
    anchorEntryId: `anchor-${id}`,
    chapterIndex,
    chapterTitle,
    isReread: false,
    steps: Array.from({ length: stepCount }, (_, i) =>
      makeStep(chapterIndex, chapterTitle, i, opts?.explanation),
    ),
    sideThreads: Array.from({ length: questionCount }, (_, i) => ({
      id: `qa-${id}-${i}`,
      userMessageIndex: 100 + i,
      question: `追问 ${i + 1}`,
      answer: `解答 ${i + 1}`,
      streaming: false,
    })),
  };
}

function makeDoc(runs: GuideChapterRun[]): GuideDocument {
  const steps = runs.flatMap((run) => run.steps);
  return {
    bookId: "book-1",
    sessionId: "sess-1",
    steps,
    pendingSteps: [],
    incompleteSteps: [],
    runs,
    chapters: [],
    orphanSideThreads: [],
    markers: [],
    memory: null,
    hasStarted: runs.length > 0,
    totalQuestions: runs.reduce((sum, run) => sum + run.sideThreads.length, 0),
  };
}

const sampleToc: BookTocEntry[] = [
  { index: 0, label: "贡比涅停战协定", ancestors: ["第一部 西线"], depth: 1, hrefs: ["c0.xhtml"], chars: 100, parts: 1, blocks: 4, partStarts: [0] },
  { index: 1, label: "迈向对苏战争", ancestors: ["第二部 转向东方"], depth: 1, hrefs: ["c1.xhtml"], chars: 100, parts: 1, blocks: 4, partStarts: [0] },
  { index: 2, label: "对苏战争的军事准备", ancestors: ["第二部 转向东方"], depth: 1, hrefs: ["c2.xhtml"], chars: 100, parts: 1, blocks: 4, partStarts: [0] },
];

describe("GuideChapterBar", () => {
  it("groups guided chapters into a pruned collapsible tree with only the active branch expanded by default", () => {
    const runs = [
      makeRun("r-0", 0, "贡比涅停战协定", { steps: 1 }),
      makeRun("r-1", 1, "迈向对苏战争", { steps: 1, questions: 2 }),
      makeRun("r-2", 2, "对苏战争的军事准备", { steps: 2 }),
    ];
    const onSelectRun = vi.fn();

    render(
      <GuideChapterBar
        document={makeDoc(runs)}
        bookToc={sampleToc}
        activeRun={runs[1]}
        activeRunIndex={1}
        isViewingHistory
        onSelectRun={onSelectRun}
        onJumpLatest={vi.fn()}
        onJumpToHit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("guide-chapter-switcher"));

    // Both part folders exist, but only Part 2 (holding active run r-1) is expanded initially.
    const folders = screen.getAllByTestId("guide-chapter-folder");
    expect(folders).toHaveLength(2);
    expect(folders[0].getAttribute("aria-expanded")).toBe("false");
    expect(folders[1].getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText("贡比涅停战协定")).toBeNull();
    const visibleOptions = screen.getAllByTestId("guide-chapter-option");
    expect(visibleOptions.map((el) => el.textContent)).toEqual([
      expect.stringContaining("迈向对苏战争"),
      expect.stringContaining("对苏战争的军事准备"),
    ]);

    // Single-step chapters omit "1 节" noise; multi-step chapters still show "2 节".
    expect(screen.queryByText("1 节")).toBeNull();
    expect(screen.getByText("2 节")).toBeTruthy();
    // Follow-up count renders with accessible label.
    expect(screen.getByLabelText("2 条追问")).toBeTruthy();

    // Clicking the collapsed folder reveals Part 1's chapter.
    fireEvent.click(folders[0]);
    expect(screen.getByText("贡比涅停战协定")).toBeTruthy();

    // Expand all / collapse all controls work cleanly.
    fireEvent.click(screen.getByTestId("guide-chapter-collapse-all"));
    expect(screen.queryByText("贡比涅停战协定")).toBeNull();
    expect(screen.getAllByTestId("guide-chapter-option")).toHaveLength(2);

    fireEvent.click(screen.getByTestId("guide-chapter-expand-all"));
    expect(screen.getByText("贡比涅停战协定")).toBeTruthy();
  });

  it("matches parent ancestor titles during search, displays breadcrumbs, and supports keyboard navigation", () => {
    const runs = [
      makeRun("r-0", 0, "贡比涅停战协定", { explanation: "西线停战分析" }),
      makeRun("r-1", 1, "迈向对苏战争", { explanation: "东线战略讨论" }),
      makeRun("r-2", 2, "对苏战争的军事准备", { explanation: "后勤与部署" }),
    ];
    const onSelectRun = vi.fn();

    render(
      <GuideChapterBar
        document={makeDoc(runs)}
        bookToc={sampleToc}
        activeRun={runs[0]}
        activeRunIndex={0}
        isViewingHistory
        onSelectRun={onSelectRun}
        onJumpLatest={vi.fn()}
        onJumpToHit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("guide-chapter-switcher"));
    const searchInput = screen.getByTestId("guide-chapter-search");

    // Searching by parent folder title matches its descendant guided chapters with breadcrumb.
    fireEvent.change(searchInput, { target: { value: "转向东方" } });
    const matches = screen.getAllByTestId("guide-search-chapter");
    expect(matches).toHaveLength(2);
    expect(matches[0].textContent).toContain("第二部 转向东方");
    expect(matches[0].textContent).toContain("迈向对苏战争");

    // ArrowDown twice selects the second matched chapter, Enter triggers onSelectRun.
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectRun).toHaveBeenCalledWith("r-2");
  });

  it("supports keyboard expand/collapse and jump in tree view without a query", () => {
    const runs = [
      makeRun("r-0", 0, "贡比涅停战协定"),
      makeRun("r-1", 1, "迈向对苏战争"),
    ];
    const onSelectRun = vi.fn();

    render(
      <GuideChapterBar
        document={makeDoc(runs)}
        bookToc={sampleToc}
        activeRun={runs[1]}
        activeRunIndex={1}
        isViewingHistory={false}
        onSelectRun={onSelectRun}
        onJumpLatest={vi.fn()}
        onJumpToHit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("guide-chapter-switcher"));
    const searchInput = screen.getByTestId("guide-chapter-search");

    // First ArrowDown highlights collapsed Part 1 folder; ArrowRight expands it.
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "ArrowRight" });
    expect(screen.getByText("贡比涅停战协定")).toBeTruthy();

    // Next ArrowDown moves onto "贡比涅停战协定", Enter selects it.
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectRun).toHaveBeenCalledWith("r-0");
  });

  it("gracefully degrades to a flat denoised list when bookToc is omitted", () => {
    const runs = [
      makeRun("r-0", 0, "第一章", { steps: 1 }),
      makeRun("r-1", 1, "第二章", { steps: 3 }),
    ];

    render(
      <GuideChapterBar
        document={makeDoc(runs)}
        activeRun={runs[1]}
        activeRunIndex={1}
        isViewingHistory={false}
        onSelectRun={vi.fn()}
        onJumpLatest={vi.fn()}
        onJumpToHit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("guide-chapter-switcher"));
    expect(screen.queryByTestId("guide-chapter-folder")).toBeNull();
    expect(screen.queryByTestId("guide-chapter-expand-all")).toBeNull();
    expect(screen.getAllByTestId("guide-chapter-option")).toHaveLength(2);
    expect(screen.queryByText("1 节")).toBeNull();
    expect(screen.getByText("3 节")).toBeTruthy();
  });
});
