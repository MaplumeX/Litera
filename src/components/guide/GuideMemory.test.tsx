// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GuideChapterDigestCard } from "./GuideChapterDigestCard";
import { GuideMemoryPanel } from "./GuideMemoryPanel";
import type { GuideChapterDigestRecord, GuideMemorySnapshot } from "@/types/agent";

afterEach(cleanup);

const sampleDigestRecord: GuideChapterDigestRecord = {
  entryId: "mem-1",
  timestamp: "2026-08-14T00:00:00Z",
  anchorId: "step-1",
  runAnchorId: "run-1",
  chapterIndex: 0,
  chapterTitle: "Chapter 1",
  digest: {
    thesis: "Sets up the central conflict between institutions and agency.",
    milestone: "Introduces the institutional framing.",
    points: ["Defines extractive vs. inclusive rules.", "Uses two border cities as contrast."],
    anchors: [{ term: "Inclusive rules", note: "Broad participation and property security" }],
    quotes: ["[Institutions shape incentives.](cite:0)"],
  },
};

const sampleMemory: GuideMemorySnapshot = {
  digests: { "run-1": sampleDigestRecord },
  ledger: {
    entryId: "mem-1",
    timestamp: "2026-08-14T00:00:00Z",
    anchorId: "step-1",
    chapterIndex: 0,
    chapterTitle: "Chapter 1",
    ledger: {
      arcSummary: "Chapter 1 argues that institutions explain divergence.",
      milestones: [
        { chapterIndex: 0, chapterTitle: "Chapter 1", runAnchorId: "run-1", summary: "Introduces the institutional framing." },
      ],
      entities: [{ name: "Nogales", chapters: "Ch.1", note: "Divided border city case study" }],
      openThreads: [{ chapter: "Ch.1", text: "Why do extractive elites resist reform?" }],
      inferredFocus: ["Difference from geography theory"],
    },
  },
  pinnedFocus: [{ id: "f1", text: "Compare with Acemoglu's later essays", createdAt: "2026-08-14T00:00:00Z" }],
  dismissedInferred: [],
  generatingChapters: [],
  failedChapters: {},
};

describe("GuideChapterDigestCard", () => {
  it("renders collapsed by default with thesis preview, expands to show structured sections, and triggers regenerate", () => {
    const onRegenerate = vi.fn();
    render(
      <TooltipProvider>
        <GuideChapterDigestCard
          chapterIndex={0}
          runAnchorId="run-1"
          record={sampleDigestRecord}
          bookReady
          isStreaming={false}
          onRegenerate={onRegenerate}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText(/Sets up the central conflict/)).toBeTruthy();
    expect(screen.queryByText("Defines extractive vs. inclusive rules.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { expanded: false }));

    expect(screen.getByText("Defines extractive vs. inclusive rules.")).toBeTruthy();
    expect(screen.getByText("Inclusive rules")).toBeTruthy();
    fireEvent.click(screen.getByTestId("guide-digest-regenerate"));
    expect(onRegenerate).toHaveBeenCalledWith(0, "run-1");
  });

  it("renders retry action when generation failed without an existing digest", () => {
    const onRegenerate = vi.fn();
    render(
      <TooltipProvider>
        <GuideChapterDigestCard
          chapterIndex={1}
          runAnchorId="run-2"
          record={null}
          error="Network timeout"
          bookReady
          isStreaming={false}
          onRegenerate={onRegenerate}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /重试|Retry/i }));
    expect(onRegenerate).toHaveBeenCalledWith(1, "run-2");
  });
});

describe("GuideMemoryPanel", () => {
  it("renders ledger sections, jumps to chapter on milestone click, and updates Reader Focus", () => {
    const onOpenChange = vi.fn();
    const onJumpToChapter = vi.fn();
    const onUpdateReaderFocus = vi.fn();
    const onRefreshLedger = vi.fn();

    render(
      <TooltipProvider>
        <GuideMemoryPanel
          open
          onOpenChange={onOpenChange}
          memory={sampleMemory}
          contextStats={{ recapCount: 1, activeTokens: 4200, windowTarget: 35_000, hasLedger: true, ledgerChapterCount: 1, focusCount: 1 }}
          bookReady
          isStreaming={false}
          onJumpToChapter={onJumpToChapter}
          onUpdateReaderFocus={onUpdateReaderFocus}
          onRefreshLedger={onRefreshLedger}
          onResetContext={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("Chapter 1 argues that institutions explain divergence.")).toBeTruthy();
    expect(screen.getByText("Nogales")).toBeTruthy();
    expect(screen.getByText("Why do extractive elites resist reform?")).toBeTruthy();
    expect(screen.getByText("Compare with Acemoglu's later essays")).toBeTruthy();
    expect(screen.getByText("Difference from geography theory")).toBeTruthy();

    // Add a new pinned Reader Focus note.
    fireEvent.change(screen.getByTestId("guide-memory-focus-input"), {
      target: { value: "Track colonial legacy arguments" },
    });
    fireEvent.click(screen.getByTestId("guide-memory-focus-add"));
    expect(onUpdateReaderFocus).toHaveBeenCalledWith({
      items: expect.arrayContaining([
        expect.objectContaining({ id: "f1" }),
        expect.objectContaining({ text: "Track colonial legacy arguments" }),
      ]),
    });

    // Click chapter milestone jumps to chapter and closes panel.
    fireEvent.click(screen.getByText("Introduces the institutional framing."));
    expect(onJumpToChapter).toHaveBeenCalledWith(0);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    // Refresh ledger action fires cleanly.
    fireEvent.click(screen.getByTestId("guide-memory-refresh"));
    expect(onRefreshLedger).toHaveBeenCalledTimes(1);
  });
});
