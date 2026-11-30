import { describe, expect, it } from "vitest";
import {
  formatCompactTocForMemory,
  formatSideQaForMemory,
  isTrivialChapterForMemory,
  mergeLedgerMilestones,
  parseChapterMemoryOutput,
  prepareRetellingForMemory,
} from "./guide-memory";
import { formatBookMemoryContext, formatReaderFocusDelta } from "./guide-memory-format";
import type { GuideBookLedger } from "@/types/agent";

describe("guide-memory", () => {
  it("skips trivial short chapters when both source and retelling are short", () => {
    expect(isTrivialChapterForMemory(250, ["Short epigraph explanation."])).toBe(true);
    expect(isTrivialChapterForMemory(2500, ["Short summary."])).toBe(false);
    expect(isTrivialChapterForMemory(300, ["A".repeat(600)])).toBe(false);
  });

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

  it("formats compact TOC marking the finished chapter", () => {
    const toc = Array.from({ length: 5 }, (_, index) => ({ index, label: `Chapter ${index + 1}`, chars: 2000 }));
    const formatted = formatCompactTocForMemory(toc, { chapterIndex: 2, chapterTitle: "Chapter 3" });
    expect(formatted).toContain("[Ch.3 | chapterIndex 2] Chapter 3  <-- JUST FINISHED");
    expect(formatted).not.toContain("Chapter 2  <-- JUST FINISHED");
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
});
