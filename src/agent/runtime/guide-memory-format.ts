import type {
  GuideBookLedger,
  GuideLedgerThread,
  GuideRecapMarker,
  GuideReaderFocusItem,
} from "@/types/agent";

export function normalizeFocusKey(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Split a leading `[chapter/section title]` prefix from an open-thread entry.
 * Supports long multi-level TOC paths while ignoring Markdown links `[label](url)`.
 */
export function splitOpenThreadPrefix(line: string): GuideLedgerThread {
  const trimmed = line.trim();
  const match = /^\[([^\]]{1,200})\](?!\()\s*(.+)$/.exec(trimmed);
  if (match) {
    const chapter = match[1].trim();
    const text = match[2].trim();
    if (chapter && text) {
      return { chapter, text };
    }
  }
  return { text: trimmed };
}

function milestoneRangeLabel(
  chapterIndex: number,
  chapterTitle?: string,
  throughChapterIndex?: number,
  throughChapterTitle?: string,
): string {
  const startTitle = chapterTitle?.trim();
  const start = startTitle
    ? `${startTitle} (chapterIndex ${chapterIndex})`
    : `TOC entry (chapterIndex ${chapterIndex})`;
  if (throughChapterIndex === undefined || throughChapterIndex <= chapterIndex) {
    return start;
  }
  const endTitle = throughChapterTitle?.trim();
  const end = endTitle
    ? `${endTitle} (chapterIndex ${throughChapterIndex})`
    : `TOC entry (chapterIndex ${throughChapterIndex})`;
  return `${start} – ${end}`;
}

/**
 * Render the frozen `<book_memory>` model-context block injected once at a
 * `guide_window_cut` (or `Compaction`) boundary. Deterministic so repeated
 * projections inside the same epoch produce byte-identical Prompt Cache prefixes.
 */
export function formatBookMemoryContext(options: {
  ledger?: GuideBookLedger | null;
  pinnedFocus?: readonly GuideReaderFocusItem[];
  dismissedInferred?: readonly string[];
  legacyRecaps?: ReadonlyArray<Omit<GuideRecapMarker, "role">>;
}): string {
  const { ledger, pinnedFocus = [], dismissedInferred = [], legacyRecaps = [] } = options;
  const dismissed = new Set(dismissedInferred.map(normalizeFocusKey));
  const sections: string[] = [];

  if (ledger) {
    if (ledger.arcSummary.trim()) {
      sections.push(`## Book arc so far\n${ledger.arcSummary.trim()}`);
    }
    if (ledger.milestones.length > 0) {
      const lines = ledger.milestones.map((item) => {
        const label = milestoneRangeLabel(
          item.chapterIndex,
          item.chapterTitle,
          item.throughChapterIndex,
          item.throughChapterTitle,
        );
        return `- [${label}] ${item.summary.trim()}`;
      });
      sections.push(`## Chapter milestones (use search_guide_history or read_chapter for details)\n${lines.join("\n")}`);
    }
    if (ledger.entities.length > 0) {
      const lines = ledger.entities.map((entity) => {
        const span = entity.chapters?.trim() ? ` (${entity.chapters.trim()})` : "";
        return `- **${entity.name.trim()}**${span}: ${entity.note.trim()}`;
      });
      sections.push(`## Key concepts, characters & state\n${lines.join("\n")}`);
    }
    if (ledger.openThreads.length > 0) {
      const lines = ledger.openThreads.map((thread) => {
        const prefix = thread.chapter?.trim() ? `[${thread.chapter.trim()}] ` : "";
        return `- ${prefix}${thread.text.trim()}`;
      });
      sections.push(`## Open threads & foreshadowing\n${lines.join("\n")}`);
    }
  } else if (legacyRecaps.length > 0) {
    const lines = legacyRecaps.map((recap) => {
      const label = milestoneRangeLabel(
        recap.chapterIndex,
        recap.chapterTitle,
        recap.throughChapterIndex,
        recap.throughChapterTitle,
      );
      return `### ${label}\n${recap.text.trim()}`;
    });
    sections.push(`## Earlier chapter recaps\n${lines.join("\n\n")}`);
  }

  const activeInferred = (ledger?.inferredFocus ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && !dismissed.has(normalizeFocusKey(item)));
  const activePinned = pinnedFocus
    .map((item) => item.text.trim())
    .filter((text) => text.length > 0);

  if (activePinned.length > 0 || activeInferred.length > 0) {
    const focusLines: string[] = [
      ...activePinned.map((text) => `- [Pinned by reader] ${text}`),
      ...activeInferred.map((text) => `- [From earlier questions] ${text}`),
    ];
    sections.push(`## Reader focus\n${focusLines.join("\n")}`);
  }

  if (sections.length === 0) return "";
  return `<book_memory>\nLong-term companion memory for earlier chapters that slid out of the active working window (chapterIndex is an internal 0-based TOC entry ID, not the book's chapter number):\n\n${sections.join("\n\n")}\n</book_memory>`;
}

/**
 * Compact append-only tail note appended inside per-turn `readingContext` when
 * the reader edits pinned focus notes mid-epoch (or before the first window cut),
 * keeping the frozen `<book_memory>` prefix intact for Prompt Cache hits.
 */
export function formatReaderFocusDelta(pinnedFocus: readonly GuideReaderFocusItem[]): string {
  const items = pinnedFocus.map((item) => item.text.trim()).filter(Boolean);
  if (items.length === 0) return "";
  return `Reader focus notes (keep in mind and connect when relevant):\n${items.map((text) => `- ${text}`).join("\n")}`;
}
