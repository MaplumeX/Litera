# ADR: Guided sliding context and epoch-frozen dual-layer book memory

Status: implemented

## Problem

Running a whole-book Guided session on generic [two-tier session context maintenance](2026-10-13-two-tier-session-context-maintenance.md) let context grow to ~85% of the model window before Compaction fired, inflating token cost and degrading attention. Early on-spine `guideRecap` summaries also conflated model memory with chapter synthesis: they hardcoded an academic template, blocked Continue behind `maintenance?.done`, grew linearly across 30–50 chapters, duplicated retellings still in the active window, busted Prompt Cache on revision refresh, and hid paid-for synthesis from the reader.

## Decision

Guided sessions pair a **coherence-leaning sliding window** (`guide_window_cut`) with an **off-spine, dual-layer memory architecture** (`type: "guide_memory"`) that keeps Prompt Cache prefixes immutable within each window epoch:

1. **Coherence-leaning sliding window (`guide_window_cut`)**:
   - Maintains a ~35k-token working window that advances in batches (zero LLM calls), keeping the latest 2–3 guided steps intact across chapter boundaries and evicting only finished chapters whose memory bundle (or trivial-chapter skip marker, or legacy `guideRecap`) is recorded.
   - Non-adjacent chapter jumps (`|newChapter - prevChapter| > 1`) automatically emit `guide_window_cut` (`reason: "jump"`) so the destination chapter starts clean; readers also have a manual reset divider (`reason: "manual"`), and the model has `search_guide_history` for on-demand recall of evicted discussions.
   - Generic Compaction remains as a safety net for unusually huge single chapters.
2. **Two complementary layers produced in one non-blocking async LLM call**:
   - **Layer A — `ChapterDigest` (reader-facing)**: Genre-adaptive (non-fiction, fiction, history, technical) structured synthesis (`thesis`, `points`, `anchors`, optional verbatim `[quote](cite:N)` citations, `milestone`), rendered as a collapsible `GuideChapterDigestCard` at the end of each `GuideChapterGroup` and indexed by `search_guide_history`. Trivial short chapters (`chapterChars < 600 && retellingChars < 500`) skip LLM generation with a lightweight `skipped: true` marker.
   - **Layer B — `BookMemoryLedger` (bounded model brain & `GuideMemoryPanel`)**: Compact rolling ledger (~1,500–2,500 CJK chars) holding `arcSummary`, deterministically code-merged `milestones[]` (the LLM never re-emits historical milestones), capped `entities[]` (~25) and `openThreads[]` (~8), plus Reader Focus split into AI-distilled `inferredFocus` (capped ~5, dismissible) and user-authored sacred `pinnedFocus`.
   - Output uses lightweight XML-tagged Markdown (`<chapter_digest>`, `<book_ledger>`) rather than JSON so citations, LaTeX, and quotes stay resilient across providers.
3. **Off-spine persistence & spoiler-free anchoring**:
   - Both `chapter_bundle` and `reader_focus` entries carry top-level `guideMemory` and are recognized by Rust `is_off_spine_entry` (see [guided off-spine threads and step revisions](2026-11-28-guided-off-spine-threads-and-revisions.md)), so background completions never contend on `.leaf` or break S3 Sync.
   - `chapter_bundle` anchors to `finishAnchorId` (any spine prefix — rollback, side-thread, or step revision — sees only bundles within it, preventing future-chapter spoilers). `reader_focus` anchors to `null` (session root) so user-pinned notes survive chapter rollbacks and are never overwritten by AI updates.
4. **Epoch-frozen Prompt Cache invariant**:
   - Inside an active window epoch, newly arrived `chapter_bundle` entries update the UI immediately without altering the model prefix (the just-finished chapter's full retelling is already in the window).
   - At each `guide_window_cut`, the cut pins `{ memoryEntryId, focusEntryId }`; `contextBranch()` injects a single frozen `<book_memory>` block rendered from those pinned IDs until the next cut.
   - Mid-epoch user `reader_focus` edits ride as compact tail deltas inside per-turn `readingContext` rather than mutating the frozen `<book_memory>` header.

This decision builds on [guided reading architecture](2026-10-23-guided-reading-architecture.md) and supersedes the earlier on-spine `guideRecap` design (legacy `guideRecap` entries remain decoded read-only and upgradeable via Regenerate).

## Alternatives considered

- **Relying on generic 85% Compaction for Guided sessions** — Rejected due to high token spend and attention degradation across long books.
- **Spoiler-guarded Living Glossary / standalone character database** — Explicitly rejected during redesign in favour of chapter synthesis + `search_guide_history`, later refined into the bounded `entities[]` section inside `BookMemoryLedger`.
- **Single-layer on-spine `guideRecap` messages (prior implementation)** — Superseded because it duplicated active-window retellings, grew linearly across 30–50 chapters, blocked Continue on `maintenance?.done`, hardcoded academic structure, busted Prompt Cache on revision refresh, and gave readers zero visible value.
- **Mutating `<book_memory>` mid-epoch on bundle arrival or user focus edit** — Rejected because changing the prefix mid-epoch invalidates provider Prompt Cache.
- **Letting the LLM re-emit historical `milestones[]` on every chapter** — Rejected because it causes silent drift/truncation and wastes output tokens; TypeScript merges milestones deterministically.
- **JSON output schema for the memory LLM call** — Rejected because `[quote](cite:N)`, LaTeX `$...$`, and nested quotes frequently broke JSON parsing across providers; XML-tagged Markdown with graceful fallback is used instead.
- **Storing user `pinnedFocus` inside AI-updated `chapter_bundle` entries** — Rejected because AI updates could drop user notes and chapter rollbacks would erase reading goals.

## Consequences

- **Zero blocking on Continue**: Async `memoryTask` decouples from `prompt()`, so chapter transitions stay immediate; failed chapter generations show an inline retry control and catch up opportunistically (at most 1 per subsequent turn) without interrupting reading.
- **Cache sharing across off-spine contexts**: Chapter side-threads and step revisions project `contextBranch` over their spine prefix and inherit the exact same frozen `<book_memory>` prefix with zero future-chapter leakage.
- **Historical step revisions**: Revising a step in the latest bundled chapter refreshes both its `ChapterDigest` and the `BookMemoryLedger`; revising a distant historical chapter refreshes only its `ChapterDigest` to avoid cascading ledger rewrites across dozens of chapters.
- **Zero JSONL migration**: Legacy sessions with on-spine `guideRecap` entries continue rendering and projecting cleanly into `<book_memory>` until upgraded.
