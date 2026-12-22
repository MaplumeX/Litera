import { describe, expect, it, vi } from "vitest";
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import {
  formatCompactTocForMemory,
  formatSideQaForMemory,
  generateBookLedgerOnly,
  generateChapterMemoryBundle,
  mergeLedgerMilestones,
  parseBookLedgerOnlyOutput,
  parseChapterMemoryOutput,
  prepareRetellingForMemory,
} from "./guide-memory";
import { formatBookMemoryContext, formatReaderFocusDelta } from "./guide-memory-format";
import type { GuideBookLedger } from "@/types/agent";

describe("guide-memory", () => {
  it("condenses long retellings while preserving opening and closing sections", () => {
    const step1 = `START_STEP_1 ${"a".repeat(3000)} END_STEP_1`;
    const step2 = `START_STEP_2 ${"b".repeat(3000)} END_STEP_2`;
    const condensed = prepareRetellingForMemory([step1, step2], 2400);
    expect(condensed).toContain("START_STEP_1");
    expect(condensed).toContain("END_STEP_1");
    expect(condensed).toContain("START_STEP_2");
    expect(condensed).toContain("END_STEP_2");
    expect(condensed).toContain("[...middle omitted...]");
  });

  it("formats compact TOC marking the finished chapter without fabricated Ch.N numbering and preserving collapsed ancestors", () => {
    const toc = [
      { index: 0, label: "序言", ancestors: [], depth: 0, chars: 1000 },
      { index: 1, label: "第一节 背景", ancestors: ["第一部", "第一章 起源"], depth: 2, chars: 2000 },
      { index: 2, label: "第二节 演变", ancestors: ["第一部", "第一章 起源"], depth: 2, chars: 2000 },
    ];
    const formatted = formatCompactTocForMemory(toc, { chapterIndex: 2, chapterTitle: "第一部 › 第一章 起源 › 第二节 演变" });
    expect(formatted).toContain("- 第一部");
    expect(formatted).toContain("  - 第一章 起源");
    expect(formatted).toContain("    - [chapterIndex 2] 第二节 演变  <-- JUST FINISHED");
    expect(formatted).not.toContain("Ch.3");
    expect(formatted).not.toContain("第一节 背景  <-- JUST FINISHED");
  });

  it("formats <book_memory> milestones using real titles rather than fabricated Ch.(index+1)", () => {
    const formatted = formatBookMemoryContext({
      ledger: {
        arcSummary: "序言提出全书核心问题，第一章展开起源分析。",
        milestones: [
          { chapterIndex: 4, chapterTitle: "第一部 › 第一章 起源", summary: "阐明制度起源的核心机制。" },
        ],
        entities: [],
        openThreads: [],
        inferredFocus: [],
      },
    });
    expect(formatted).toContain("[第一部 › 第一章 起源 (chapterIndex 4)]");
    expect(formatted).not.toContain("Ch.5");
    expect(formatted).toContain("chapterIndex is an internal 0-based TOC entry ID, not the book's chapter number");
  });

  it("parses XML-tagged digest and ledger, merges milestones deterministically, and filters pinned/dismissed focus", () => {
    const previousLedger: GuideBookLedger = {
      arcSummary: "Chapter 1 introduced the hero.",
      milestones: [{ chapterIndex: 0, chapterTitle: "Dawn", runAnchorId: "run-1", summary: "Hero leaves home." }],
      entities: [{ name: "Aria", chapters: "Ch.1", note: "Apprentice mage" }],
      openThreads: [{ chapter: "Ch.1", text: "Missing mentor" }],
      inferredFocus: ["Magic system rules"],
    };

    const raw = `\`\`\`xml
<chapter_digest>
<thesis>Aria uncovers her mentor's cipher in the ruined archive, shifting the quest from escape to investigation.</thesis>
<milestone>Aria decodes the archive cipher and learns the guild orchestrated the ambush.</milestone>
<points>
- Aria sneaks into the flooded archive despite curfew.
- The cipher links the council to the border ambush.
</points>
<anchors>
- **Ash Cipher**: Coded ledger revealing guild payments.
- **Kael**: Reluctant archivist who aids Aria.
</anchors>
<quotes>
- [The fire never came from outside the walls.](cite:1)
- Non-citation line should be ignored
</quotes>
</chapter_digest>

<book_ledger>
<arc_summary>After fleeing home in Ch.1, Aria discovers in Ch.2 that the guild engineered the ambush.</arc_summary>
<entities>
- **Aria** (Ch.1→Ch.2): Apprentice turned investigator holding the Ash Cipher.
- **Kael** (Ch.2): Archivist ally.
</entities>
<open_threads>
- [Ch.2] Who signed the third council seal?
</open_threads>
<inferred_focus>
- Magic system rules
- Track Aria's political allies
- Dismissed topic
</inferred_focus>
</book_ledger>
\`\`\``;

    const parsed = parseChapterMemoryOutput(raw, {
      chapterIndex: 1,
      chapterTitle: "The Archive",
      runAnchorId: "run-2",
      previousLedger,
      pinnedFocus: [{ id: "f1", text: "Track Aria's political allies", createdAt: "2026-01-01T00:00:00Z" }],
      dismissedInferred: ["dismissed topic"],
    });

    expect(parsed.digest.thesis).toContain("mentor's cipher");
    expect(parsed.digest.points).toHaveLength(2);
    expect(parsed.digest.anchors).toEqual([
      { term: "Ash Cipher", note: "Coded ledger revealing guild payments." },
      { term: "Kael", note: "Reluctant archivist who aids Aria." },
    ]);
    expect(parsed.digest.quotes).toEqual(["[The fire never came from outside the walls.](cite:1)"]);

    expect(parsed.ledger).toBeDefined();
    // Deterministic merge keeps Ch.1 milestone untouched and appends Ch.2 milestone!
    expect(parsed.ledger?.milestones).toEqual([
      { chapterIndex: 0, chapterTitle: "Dawn", runAnchorId: "run-1", summary: "Hero leaves home." },
      { chapterIndex: 1, chapterTitle: "The Archive", runAnchorId: "run-2", summary: "Aria decodes the archive cipher and learns the guild orchestrated the ambush." },
    ]);
    expect(parsed.ledger?.entities).toHaveLength(2);
    expect(parsed.ledger?.entities[0]).toEqual({
      name: "Aria",
      chapters: "Ch.1→Ch.2",
      note: "Apprentice turned investigator holding the Ash Cipher.",
    });
    expect(parsed.ledger?.openThreads).toEqual([{ chapter: "Ch.2", text: "Who signed the third council seal?" }]);
    // Pinned and dismissed items are excluded from AI-inferred focus.
    expect(parsed.ledger?.inferredFocus).toEqual(["Magic system rules"]);

    // Formatting `<book_memory>` renders all sections cleanly.
    const formatted = formatBookMemoryContext({
      ledger: parsed.ledger,
      pinnedFocus: [{ id: "f1", text: "Track Aria's political allies", createdAt: "2026-01-01T00:00:00Z" }],
    });
    expect(formatted).toContain("<book_memory>");
    expect(formatted).toContain("[Pinned by reader] Track Aria's political allies");
    expect(formatted).toContain("[From earlier questions] Magic system rules");
    expect(formatReaderFocusDelta([{ id: "f1", text: "Track Aria's political allies", createdAt: "2026-01-01T00:00:00Z" }])).toContain("Track Aria's political allies");
  });

  it("updates existing milestone in-place on regeneration without duplicating", () => {
    const merged = mergeLedgerMilestones(
      [
        { chapterIndex: 0, chapterTitle: "Ch 1", runAnchorId: "r1", summary: "Old Ch 1" },
        { chapterIndex: 1, chapterTitle: "Ch 2", runAnchorId: "r2", summary: "Ch 2" },
      ],
      { chapterIndex: 0, chapterTitle: "Ch 1", runAnchorId: "r1", summary: "Refreshed Ch 1" },
    );
    expect(merged).toEqual([
      { chapterIndex: 0, chapterTitle: "Ch 1", runAnchorId: "r1", summary: "Refreshed Ch 1" },
      { chapterIndex: 1, chapterTitle: "Ch 2", runAnchorId: "r2", summary: "Ch 2" },
    ]);
  });

  it("falls back gracefully when a weaker model ignores XML tags", () => {
    const parsed = parseChapterMemoryOutput("This chapter argues that institutions shape incentives. More details follow.", {
      chapterIndex: 0,
      chapterTitle: "Intro",
      previousLedger: null,
    });
    expect(parsed.digest.rawFallback).toContain("institutions shape incentives");
    expect(parsed.digest.thesis).toContain("institutions shape incentives");
    expect(parsed.ledger?.milestones).toHaveLength(1);
  });

  it("condenses side-thread Q&A within character budget", () => {
    const text = formatSideQaForMemory([
      { question: "Why did the author reject utilitarianism?", answer: "Because it ignores individual rights." },
    ]);
    expect(text).toContain("Q: Why did the author reject utilitarianism?");
    expect(text).toContain("A (excerpt): Because it ignores individual rights.");
  });

  it("recovers structured fields even when the closing </chapter_digest> tag is omitted", () => {
    const unclosed = `<chapter_digest>
<thesis>Chapter 3 reframes state capacity as a prerequisite for markets.</thesis>
<milestone>Links state capacity to market stability.</milestone>
<points>
- Weak states cannot enforce property rights.
- Strong inclusive institutions balance accountability and capacity.
</points>
<anchors>
- **State capacity**: Ability to enforce law and deliver public goods.`;
    const parsed = parseChapterMemoryOutput(unclosed, {
      chapterIndex: 2,
      chapterTitle: "State Capacity",
      digestOnly: true,
    });
    expect(parsed.digest.rawFallback).toBeUndefined();
    expect(parsed.digest.thesis).toContain("state capacity");
    expect(parsed.digest.points).toHaveLength(2);
    expect(parsed.digest.anchors).toEqual([
      { term: "State capacity", note: "Ability to enforce law and deliver public goods." },
    ]);
  });

  it("parses ledger-only whole-book synthesis while combining deterministic and filled milestones", () => {
    const raw = `<book_ledger>
<arc_summary>Chapters 1 through 3 trace how institutions emerge, consolidate, and diverge.</arc_summary>
<entities>
- **Inclusive rules** (Ch.1→Ch.3): Broadly distributed political and economic incentives.
</entities>
<open_threads>
- [Ch.3] Why did Venice reverse course?
</open_threads>
<inferred_focus>
- Institutional persistence
- Pinned focus topic
</inferred_focus>
<missing_milestones>
- [chapterIndex 1] Legacy chapter two contrasts colonial trajectories.
</missing_milestones>
</book_ledger>`;

    const ledger = parseBookLedgerOnlyOutput(raw, {
      chapters: [
        {
          chapterIndex: 0,
          chapterTitle: "Ch 1",
          runAnchorId: "r1",
          digest: {
            thesis: "Thesis 1",
            milestone: "Deterministic Ch 1 milestone.",
            points: ["P1"],
            anchors: [],
            quotes: [],
          },
        },
        {
          chapterIndex: 1,
          chapterTitle: "Ch 2",
          runAnchorId: "r2",
          legacyRecapText: "Legacy recap of Ch 2.",
        },
        {
          chapterIndex: 2,
          chapterTitle: "Ch 3",
          runAnchorId: "r3",
          digest: {
            thesis: "Thesis 3",
            milestone: "Deterministic Ch 3 milestone.",
            points: ["P3"],
            anchors: [],
            quotes: [],
          },
        },
      ],
      pinnedFocus: [{ id: "f1", text: "Pinned focus topic", createdAt: "2026-01-01T00:00:00Z" }],
      dismissedInferred: [],
    });

    expect(ledger.arcSummary).toContain("Chapters 1 through 3");
    expect(ledger.milestones).toEqual([
      { chapterIndex: 0, chapterTitle: "Ch 1", runAnchorId: "r1", summary: "Deterministic Ch 1 milestone." },
      { chapterIndex: 1, chapterTitle: "Ch 2", runAnchorId: "r2", summary: "Legacy chapter two contrasts colonial trajectories." },
      { chapterIndex: 2, chapterTitle: "Ch 3", runAnchorId: "r3", summary: "Deterministic Ch 3 milestone." },
    ]);
    expect(ledger.inferredFocus).toEqual(["Institutional persistence"]);
  });

  it("forwards clamped thinkingLevel as reasoning and scales maxTokens for reasoning models", async () => {
    const reasoningModel: Model<Api> = {
      id: "reasoner-1",
      name: "Reasoner 1",
      api: "openai-responses",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      reasoning: true,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: 32_000,
    };
    const nonReasoningModel: Model<Api> = {
      ...reasoningModel,
      id: "plain-1",
      reasoning: false,
    };

    const captured: Array<SimpleStreamOptions | undefined> = [];
    const makeStream = (text: string) => ({
      [Symbol.asyncIterator]: async function* () {},
      result: async () => ({
        role: "assistant" as const,
        content: [{ type: "text" as const, text }],
        stopReason: "stop" as const,
      }),
    });

    const bundleXml = `<chapter_digest><thesis>Core thesis.</thesis><milestone>M1.</milestone><points>- P1</points><anchors>- **A**: B</anchors><quotes></quotes></chapter_digest><book_ledger><arc_summary>Arc.</arc_summary><entities></entities><open_threads></open_threads><inferred_focus></inferred_focus></book_ledger>`;
    const ledgerXml = `<book_ledger><arc_summary>Fresh arc.</arc_summary><entities></entities><open_threads></open_threads><inferred_focus></inferred_focus></book_ledger>`;

    const streamFn = vi.fn((_model, _ctx, options) => {
      captured.push(options as SimpleStreamOptions | undefined);
      const isBundle = captured.length <= 3;
      return makeStream(isBundle ? bundleXml : ledgerXml) as never;
    });

    await generateChapterMemoryBundle(
      { bookTitle: "Book", chapterIndex: 0, retelling: ["Explanation text."] },
      reasoningModel,
      "sk-test",
      undefined,
      streamFn,
      "high",
    );
    expect(captured[0]?.reasoning).toBe("high");
    expect(captured[0]?.maxTokens).toBe(16_000);

    await generateChapterMemoryBundle(
      { bookTitle: "Book", chapterIndex: 0, retelling: ["Explanation text."] },
      reasoningModel,
      "sk-test",
      undefined,
      streamFn,
      "off",
    );
    expect(captured[1]?.reasoning).toBeUndefined();
    expect(captured[1]?.maxTokens).toBe(8_000);

    await generateChapterMemoryBundle(
      { bookTitle: "Book", chapterIndex: 0, retelling: ["Explanation text."] },
      nonReasoningModel,
      "sk-test",
      undefined,
      streamFn,
      "high",
    );
    expect(captured[2]?.reasoning).toBeUndefined();
    expect(captured[2]?.maxTokens).toBe(2_800);

    await generateBookLedgerOnly(
      {
        bookTitle: "Book",
        chapters: [{ chapterIndex: 0, retelling: ["Explanation text."] }],
      },
      reasoningModel,
      "sk-test",
      undefined,
      streamFn,
      "low",
    );
    expect(captured[3]?.reasoning).toBe("low");
    expect(captured[3]?.maxTokens).toBe(6_000);
  });

  it("parses long multi-level TOC paths in open_threads without mis-parsing Markdown links", () => {
    const longPath = "第二卷 › 第一篇 资本形态变化及其循环 › 第四章 循环过程的三个公式";
    const parsed = parseChapterMemoryOutput(
      `<chapter_digest>
<thesis>总结产业资本循环公式。</thesis>
<milestone>确立三种循环公式的统一关系。</milestone>
<points>
- 分析三种循环公式。
</points>
<anchors></anchors>
<quotes></quotes>
</chapter_digest>
<book_ledger>
<arc_summary>进入第二卷资本流通过程。</arc_summary>
<entities></entities>
<open_threads>
- [${longPath}] 商人资本如何取得利润，仍待后续说明。
- [第二卷 › 第二篇 资本周转] 固定资本折旧与更新的时间错位。
- [引用条款](cite:2) 是否在后文继续展开？
</open_threads>
<inferred_focus></inferred_focus>
</book_ledger>`,
      { chapterIndex: 10, chapterTitle: longPath, runAnchorId: "run-10" },
    );

    expect(parsed.ledger?.openThreads).toEqual([
      { chapter: longPath, text: "商人资本如何取得利润，仍待后续说明。" },
      { chapter: "第二卷 › 第二篇 资本周转", text: "固定资本折旧与更新的时间错位。" },
      { text: "[引用条款](cite:2) 是否在后文继续展开？" },
    ]);
  });
});
