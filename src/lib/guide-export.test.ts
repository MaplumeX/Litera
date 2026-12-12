import { describe, expect, it } from "vitest";
import { projectGuideDocument } from "./guide-document";
import {
  buildGuideStepNote,
  cleanGuideCitations,
  defaultGuideExportFileName,
  extractGuideProseSegments,
  formatGuideExportMarkdown,
} from "./guide-export";
import type { AgentMessage, GuideStep } from "@/types/agent";

const step0: GuideStep = {
  from: { chapterIndex: 0, chapterTitle: "第一章 起源", block: 0, paragraph: 1 },
  to: { chapterIndex: 0, chapterTitle: "第一章 起源", block: 5, paragraph: 6 },
};

describe("guide-export", () => {
  it("cleans internal cite:N links and extracts pure prose segments", () => {
    expect(cleanGuideCitations("作者说[存在先于本质](cite:0)。")).toBe("作者说“存在先于本质”。");

    const messages: AgentMessage[] = [
      { role: "user", content: "继续", guideRequest: {} },
      {
        role: "assistant",
        content: "## 核心论点\n\n作者指出[历史是连续的](cite:0)。",
        blocks: [
          { type: "toolCall", toolCall: { toolCallId: "t1", tool: "guide_step", params: {}, done: true, guide: step0 } },
          { type: "text", text: "## 核心论点\n\n作者指出[历史是连续的](cite:0)。" },
        ],
      },
      { role: "user", content: "这里的连续指什么？" },
      { role: "assistant", content: "指制度的[路径依赖](cite:0)。" },
    ];

    const doc = projectGuideDocument({ bookId: "b1", sessionId: "g1", messages });
    const segments = extractGuideProseSegments(doc);
    expect(segments).toHaveLength(1);
    expect(segments[0].markdown).toBe("## 核心论点\n\n作者指出“历史是连续的”。");
    expect(segments[0].plainText).toBe("核心论点\n\n作者指出“历史是连续的”。");

    const md = formatGuideExportMarkdown(doc, { bookTitle: "大转型", includeSideQuestions: true });
    expect(md).toContain("# 大转型");
    expect(md).toContain("## 第一章 起源");
    expect(md).toContain("作者指出“历史是连续的”。");
    expect(md).toContain("> **Q:** 这里的连续指什么？");
    expect(md).toContain("> 指制度的“路径依赖”。");

    const mdNoQa = formatGuideExportMarkdown(doc, { bookTitle: "大转型", includeSideQuestions: false });
    expect(mdNoQa).not.toContain("**Q:**");
  });

  it("excludes interrupted guided step attempts from exported Markdown", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "继续带读", guideRequest: {} },
      {
        role: "assistant",
        content: "第一章正文讲解。",
        blocks: [
          { type: "toolCall", toolCall: { toolCallId: "t1", tool: "guide_step", params: {}, done: true, guide: step0 } },
          { type: "text", text: "第一章正文讲解。" },
        ],
      },
      { role: "user", content: "继续带读", guideRequest: {} },
      {
        role: "assistant",
        content: "被中断的半截讲解",
        stopReason: "aborted",
        blocks: [
          { type: "toolCall", toolCall: { toolCallId: "t2", tool: "guide_step", params: {}, done: true } },
          { type: "text", text: "被中断的半截讲解" },
        ],
      },
    ];

    const doc = projectGuideDocument({ bookId: "b1", sessionId: "g1", messages });
    const md = formatGuideExportMarkdown(doc, { bookTitle: "大转型", includeSideQuestions: true });
    expect(md).toContain("第一章正文讲解。");
    expect(md).not.toContain("继续带读");
    expect(md).not.toContain("被中断的半截讲解");
  });

  it("sanitizes filenames safely for save_text_file", () => {
    expect(defaultGuideExportFileName("A/B:C*D")).toBe("A B C D-guide.md");
    expect(defaultGuideExportFileName("   ")).toBe("litera-guide-guide.md");
  });

  it("exports the currently selected off-spine step revision", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "继续", guideRequest: {} },
      {
        role: "assistant",
        content: "原始简短讲解。",
        blocks: [
          { type: "toolCall", toolCall: { toolCallId: "t1", tool: "guide_step", params: {}, done: true, guide: step0 } },
          { type: "text", text: "原始简短讲解。" },
        ],
      },
    ];
    const doc = projectGuideDocument({
      bookId: "b1",
      sessionId: "g1",
      messages,
      branchAnchors: ["u1", "a1"],
      stepRevisions: {
        a1: {
          targetAnchorId: "a1",
          activeRevisionId: "rev-deep",
          revisions: [
            {
              revisionId: "rev-deep",
              timestamp: "2026-04-01T00:05:00Z",
              pace: "deep",
              content: "深入修订版讲解，引用[核心原文](cite:0)。",
              blocks: [{ type: "text", text: "深入修订版讲解，引用[核心原文](cite:0)。" }],
            },
          ],
        },
      },
    });
    const md = formatGuideExportMarkdown(doc, { bookTitle: "大转型", includeSideQuestions: true });
    expect(md).toContain("深入修订版讲解，引用“核心原文”。");
    expect(md).not.toContain("原始简短讲解。");
  });

  it("builds a clean book highlight note from a guided step", () => {
    const note = buildGuideStepNote({
      label: "第一章 起源（第 1–6 段）",
      explanation: "## 要点\n\n作者强调[市场嵌入社会](cite:0)。",
    });
    expect(note).toEqual({
      excerpt: "第一章 起源（第 1–6 段）",
      note: "要点\n\n作者强调“市场嵌入社会”。",
      color: "blue",
    });
  });

  it("cleans inline book-image markdown out of exported Markdown and plain text", () => {
    expect(
      cleanGuideCitations("如图：\n\n![图 1 财政曲线](book-image:OPS/images/fig1.png)\n\n继续说明。"),
    ).toBe("如图：\n\n[图 1 财政曲线]\n\n继续说明。");

    const note = buildGuideStepNote({
      label: "第一章",
      explanation: "见下图：\n\n![图 1 财政曲线](book-image:OPS/images/fig1.png)\n\n结论成立。",
    });
    expect(note.note).toBe("见下图：\n\n[图 1 财政曲线]\n\n结论成立。");
    expect(note.note).not.toContain("book-image:");
    expect(note.note).not.toContain("!");
  });
});
