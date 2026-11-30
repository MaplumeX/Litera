# Spec: Dual-Layer Guided Memory (Chapter Recap Cards & Epoch-Frozen Book Memory Ledger)

Status: resolved

## Problem Statement

Today's `Chapter recap` mechanism (`src/agent/runtime/recap.ts`, `embedded-runtime.ts`, `pi-session.ts`) conflates two distinct jobs—**model long-term memory** and **chapter-level synthesis**—and underdelivers on both:

1. **Isolated, genre-biased, overcrowded generation.** `generateChapterRecap` receives only `bookTitle`, chapter label, and raw step retellings—no TOC structure, no prior chapter continuity, and no reader side-thread questions. Its prompt hardcodes academic/non-fiction structure (arguments, rebuttals, scholars/schools) while cramming thesis + up to 8 points + definitions + up to 3 verbatim `[quote](cite:N)` citations into ~550 CJK chars (280 words), producing hollow summaries that miss narrative/technical essentials.
2. **Blocking chapter transitions.** `prompt()` awaits `this.maintenance?.done` (`embedded-runtime.ts:494`), forcing the reader to stall whenever they press Continue right after finishing a chapter—even though that chapter's full retelling is still sitting in the active sliding window.
3. **Noisy, linear-growth context injection & cache fragility.** `contextBranch()` flattens every historical recap into separate leading `role: "user"` messages, duplicates full retellings + recaps for chapters still inside the working window, and grows linearly over 30–50 chapter books. Refreshing a recap after a step revision moves the entry and busts Prompt Cache.
4. **Zero visible value for the reader.** Despite paying an extra LLM call per chapter, recaps are hidden (`display: false`) and skipped by `GuideDocument`. The reader sees only a count ("已载入 N 份章节回顾") in `GuideBar`'s context popover, with no chapter takeaway, no whole-book progression view, and no way to inspect or steer what the assistant remembers.

## Core Decisions

Redesign Guided session memory into a **two-layer, off-spine, cache-preserving architecture** with zero JSONL migration and full S3 `Sync` compatibility:

### 1. Two Complementary Layers

#### Layer A — Structured Chapter Recap (`ChapterDigest`) — Reader-Facing & Archived Per Chapter Run
Generated asynchronously when a chapter finishes (skipping trivial short chapters), displayed as a quiet **collapsible recap card at the end of each `GuideChapterGroup`**, and indexed by `search_guide_history`:
- **Genre-adaptive prompt** (no hardcoded academic template):
  - Non-fiction / philosophy / social science: thesis, argument progression, definitions/concepts, interlocutors/debates.
  - Fiction / narrative / drama: plot turns, character states & relationships, motifs, foreshadowing/open threads.
  - History / biography: timeline turning points, actors/factions, causal chains.
  - Technical / textbook: core abstractions/models/formulas, prerequisites, key examples/counterexamples.
- **Rich, non-blind input:** compact Book TOC outline (marking chapter position), previous Book Memory Ledger snapshot (for genuine "role in the book" continuity), all active-revision step retellings for the chapter (chunk-safe without blind tail slicing), and condensed reader questions/answers from the chapter's off-spine `sideThread`.
- **High-signal structured fields:**
  - `thesis`: 1 sentence situating the chapter in the book's progression.
  - `points`: 3–6 substantive, ordered takeaways.
  - `anchors`: concise `{ term, note }` entries (concepts, characters, mechanisms, motifs) that help the reader scan and give the model exact keywords for `search_guide_history`.
  - `quotes`: 0–2 truly pivotal verbatim `[exact quote](cite:CHAPTER_INDEX)` citations (optional—never padded).
  - `milestone`: 1 crisp sentence for the whole-book progression timeline.

#### Layer B — Rolling Book Memory Ledger (`BookMemoryLedger`) — Model Brain & Transparent Companion Panel
A compact, bounded-size (~1,500–2,500 CJK chars / ~800–1,300 words) living memory updated **in the same single async LLM call** that generates Layer A (zero extra round-trips):
1. **Whole-Book Arc & Chapter Milestones (`arcSummary` + `milestones[]`):**
   - `arcSummary`: 2–3 sentences synthesizing the book's overarching trajectory so far.
   - `milestones[]`: **code-merged deterministically** (`prevLedger.milestones` + this chapter's new `milestone`, updated in-place on re-read/regeneration). The LLM never re-types old milestones—eliminating silent historical drift/truncation, saving output tokens, and guaranteeing exact `chapterIndex` + `runAnchorId` links for UI jump-to-chapter navigation.
2. **Concepts & Characters Ledger (`entities[]`, capped ~25):** Updated *in place* as ideas are refined or characters evolve across chapters (e.g., `Ch.2→Ch.7`), rather than repeating stale descriptions across 20 flat recaps.
3. **Open Threads & Foreshadowing (`openThreads[]`, capped ~8):** Unresolved questions, promised later arguments, or narrative mysteries; removed once resolved in a later chapter.
4. **Reader Focus (`inferredFocus[]` + User-Pinned `pinnedFocus[]`):**
   - `inferredFocus` (AI-maintained, capped ~5): recurring themes or confusions distilled from chapter `sideThread` Q&As (user may dismiss individual inferred items).
   - `pinnedFocus` (user-authored, sacred): reader-added focus notes/goals stored in separate `reader_focus` entries so AI updates **never** overwrite or delete them.

### 2. Off-Spine Persistence (`guideMemory`) — Non-Blocking, Spoiler-Free, S3 Sync Safe

Store all new memory records as **off-spine JSONL entries** (`type: "guide_memory"`, tagged with top-level `guideMemory: { ... }`), mirroring `sideThread` and `stepRevision`:
- **Rust (`src-tauri/src/pi_sessions.rs`):** Add `|| entry.get("guideMemory").is_some_and(Value::is_object)` to `is_off_spine_entry`.
- **Zero spine contention:** A background memory job finishing 5 seconds after the user already pressed Continue into Chapter $N+1$ appends cleanly with `expected_leaf_id = finishAnchorId` without ever touching `.leaf`, colliding with active spine streaming, or injecting messages into the live turn.
- **Spoiler-free branch & rollback isolation:**
  - `chapter_bundle` entries anchor to `finishAnchorId` (the spine entry of the step that finished the chapter). Any spine prefix `P` (active branch after rollback, chapter `sideThread` prefix, or `stepRevision` prefix) sees **only** `chapter_bundle` entries whose `anchorId ∈ P`. Rolling back to Chapter 5 automatically reverts both Chapter Recaps and Book Memory Ledger to Chapter 5.
  - `reader_focus` entries anchor to `null` (session root) so the reader's own reading goals survive chapter rollbacks and can be set even before Chapter 1 starts.
- **Zero migration & legacy compatibility:** Existing Guided sessions with on-spine `guideRecap` entries continue decoding as legacy read-only chapter recaps (upgradeable via Regenerate) and fold into a single `<book_memory>` block when no `guide_memory` ledger exists yet.

### 3. Epoch-Frozen Prompt Cache Protection

Separating **storage/UI freshness** from **model context injection** preserves 100% Prompt Cache hit rate inside every sliding-window epoch:

1. **Inside a window epoch (between `guide_window_cut`s):**
   - When Chapter $N$ finishes, the async job writes `chapter_bundle(N)` off-spine and emits `guide_memory_updated`.
   - **UI updates immediately** (Chapter $N$ recap card appears; Book Memory panel reflects `Ledger@N`).
   - **Model context prefix does NOT change** and does NOT append a duplicate recap at the tail—Chapter $N$'s full retelling is still in the active working window, so the prefix `[System, bookSnapshot, Frozen <book_memory>, ...recent steps]` remains byte-identical and strictly append-only.
2. **At a `guide_window_cut` boundary (batch >35k tokens, non-adjacent jump, or manual reset):**
   - Prompt Cache resets here inevitably because older turns are being evicted.
   - `guide_window_cut` **pins** `{ memoryEntryId, focusEntryId }`—pointing to the latest `chapter_bundle` ledger covering the evicted chapters (`spine[0 .. keptIndex)`) and the latest `reader_focus` entry.
   - `contextBranch()` projects:
     ```text
     [bookSnapshot]
     [Single <book_memory> message rendered from cut.memoryEntryId + cut.focusEntryId]
     [Kept recent 2–3 guided steps...]
     ```
   - This prefix stays **frozen** until the next `guide_window_cut`!
3. **Mid-epoch Reader Focus edits without cache bust:**
   - If the user adds/edits/deletes a `pinnedFocus` item mid-epoch (`latestFocus.id !== cut.focusEntryId`), we do **not** mutate the frozen `<book_memory>` header. Instead, the outgoing turn's per-turn `readingContext` (already appended at the tail of each turn) includes a compact `[Reader focus updated]` delta until the next `guide_window_cut` folds it into the frozen header.
4. **Side-thread & Step-revision cache sharing:**
   - Because `sideThreadContextEntries` and `stepRevisionContextEntries` project `contextBranch` over the exact spine prefix up to that chapter/step, they inherit the exact same frozen `<book_memory>` prefix—maximizing Prompt Cache reuse with zero future-chapter spoilers.

### 4. Non-Blocking Async Scheduling & Trivial-Chapter Skipping

- **Decouple from `prompt()`:** Remove `await this.maintenance?.done` blocking on chapter memory generation. Separate `memoryTask` (non-blocking off-spine generation queue) from `windowMaintenance` (fast synchronous-style prune/cut before/after prompt).
- **Trivial chapter policy:** Chapters where `chapterChars < 600` and `retellingChars < 500` (e.g. epigraphs, short interludes, front matter) skip the LLM call and write a lightweight `skipped: true` marker (or deterministic 1-line milestone from title/first line) so `isStepSafeToDrop` never stalls window eviction.
- **Eviction safety (`isStepSafeToDrop`):** A finished chapter cannot be evicted by a `batch` `guide_window_cut` until its `chapter_bundle` (or `skipped` marker, or legacy `guideRecap`) exists. Since `minKeepSteps = 2` keeps the just-finished chapter in the window anyway, the background task finishes well before eviction is ever needed.
- **Manual reset / Non-adjacent jump:** If a `memoryTask` is actively running for the chapter being left behind, wait briefly (bounded e.g. 4s, abortable) or commit the cut pinning the latest available ledger (and keep any un-bundled chapter retryable in the background).
- **Step revision sync:** Revising a step in a chapter that already has a `chapter_bundle` triggers an async refresh for that chapter's `ChapterDigest`; if it is the latest bundled chapter, the Ledger updates in the same call (revising a distant historical chapter refreshes only its `ChapterDigest` to avoid cascading 15 ledger rewrites, folding corrections into the next ledger update).
- **Failure recovery:** Failures never block reading or surface intrusive errors; the failed chapter shows a subtle "生成失败 · 重试" action in its chapter recap slot and auto-retries after the next completed turn (at most 1 catch-up chapter per turn).

### 5. Reader-Facing UI in Guide Workspace

#### A. Collapsible Chapter Recap Card (`GuideChapterDigestCard`)
Rendered quietly inside `GuideChapterGroup` after the chapter's committed steps (only once the chapter run is completed or already has a digest/legacy recap, or while generating):
- **Collapsed by default:** One calm row showing icon + `本章复盘` + the 1-sentence `thesis` preview (truncated cleanly) + expand chevron. While generating in the background: subtle `正在整理本章复盘…` shimmer/spinner.
- **Expanded view:**
  - `thesis` lead paragraph
  - Ordered bullet list of `points`
  - Compact `anchors` chips/rows (`term` — `note`)
  - Optional `quotes` rendered through the existing `Citation` component (verified clickable links back to the Book pane!)
  - Quiet footer actions: `重新生成` (regenerates this chapter's digest; if latest, refreshes ledger too).
- **Legacy recap fallback:** Renders legacy `guideRecap` markdown with a `重新生成` button to upgrade to the new structured card.

#### B. Book Memory Panel (`GuideMemoryPanel` / Drawer)
Upgrades the existing `Layers` popover in `GuideBar` (and accessible from `GuideWorkspace` header/dock):
- Keep quick context-window meter (`工作窗口 Xk / 35k` + `折叠上下文` button) at the top or footer of the panel.
- Four clean sections inside a scrollable sheet/popover/drawer:
  1. **全书主线演进**：`arcSummary` + clickable `milestones[]` list (clicking a chapter milestone calls `scrollToChapter` / switches focused run in `GuideWorkspace`).
  2. **核心概念与人物**：`entities[]` cards/rows showing name, chapter span badge (`Ch.2→Ch.7`), and current evolved note.
  3. **未解线索与伏笔**：`openThreads[]` list (hidden if empty).
  4. **读者关注点**：
     - **我的关注点（可手动增删改）**：inline quick-add input (`+ 添加希望 AI 持续留意的关注点…`), edit/delete per item. Persists immediately via off-spine `reader_focus` entry.
     - **AI 提炼的关注点**（来自侧边追问）：compact list with a `×` dismiss button (and optional `置顶` to promote into user-pinned focus).
- Header actions: `刷新账本` (rebuild/refresh latest chapter bundle + ledger), subtle status badge showing up to which chapter the ledger is synced.

## Data Schema & Wire Protocol

### Off-Spine JSONL Entries (`type: "guide_memory"`)

```ts
// 1. Chapter Digest + Rolling Ledger snapshot (anchored to spine finish step)
export interface GuideChapterBundleEntry {
  type: "guide_memory";
  id: string;
  parentId: string; // finishAnchorId (spine entry id)
  timestamp: string;
  guideMemory: {
    kind: "chapter_bundle";
    anchorId: string; // finishAnchorId
    runAnchorId: string | null; // GuideChapterRun.anchorEntryId
    chapterIndex: number;
    chapterTitle?: string;
    throughChapterIndex?: number;
    throughChapterTitle?: string;
    skipped?: boolean;
  };
  digest?: GuideChapterDigest;
  ledger?: GuideBookLedger;
  meta?: {
    modelId?: string;
    provider?: string;
    sourceSideQaCount?: number;
  };
}

// 2. User-authored Reader Focus snapshot (root-anchored, survives chapter rollback)
export interface GuideReaderFocusEntry {
  type: "guide_memory";
  id: string;
  parentId: null;
  timestamp: string;
  guideMemory: {
    kind: "reader_focus";
    anchorId: null;
  };
  items: GuideReaderFocusItem[];
  dismissedInferred?: string[];
}
```

### Structured Types (`src/types/agent.ts`)

```ts
export interface GuideDigestAnchor {
  term: string;
  note: string;
}

export interface GuideChapterDigest {
  thesis: string;
  points: string[];
  anchors: GuideDigestAnchor[];
  quotes: string[]; // Markdown citation strings like `[quote](cite:3)`
  milestone: string;
  /** Raw text fallback when parsing a degraded model output or legacy recap. */
  rawFallback?: string;
  /** True when projected from a legacy on-spine `guideRecap` entry. */
  legacy?: boolean;
}

export interface GuideLedgerMilestone {
  chapterIndex: number;
  chapterTitle?: string;
  throughChapterIndex?: number;
  throughChapterTitle?: string;
  runAnchorId?: string | null;
  summary: string;
}

export interface GuideLedgerEntity {
  name: string;
  note: string;
  chapters?: string;
}

export interface GuideLedgerThread {
  text: string;
  chapter?: string;
}

export interface GuideBookLedger {
  arcSummary: string;
  milestones: GuideLedgerMilestone[];
  entities: GuideLedgerEntity[];
  openThreads: GuideLedgerThread[];
  inferredFocus: string[];
}

export interface GuideReaderFocusItem {
  id: string;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

export interface GuideMemorySnapshot {
  /** Latest digest per chapter run (keyed by runAnchorId or chapter range key). */
  digests: Record<string, GuideChapterDigestRecord>;
  /** Latest Book Memory Ledger on the active spine, or null before first bundle. */
  ledger: GuideBookLedgerRecord | null;
  /** User-pinned reader focus notes (root-anchored). */
  pinnedFocus: GuideReaderFocusItem[];
  /** Dismissed AI-inferred focus strings. */
  dismissedInferred: string[];
  /** Chapters currently generating memory in the background (UI spinner state). */
  generatingChapters: number[];
  /** Chapters whose latest memory generation failed (UI retry state). */
  failedChapters: Record<number, string>;
}
```

### Pinned `guide_window_cut` Extension

```ts
// Existing entry type `guide_window_cut` gains optional pinned memory ids:
{
  type: "guide_window_cut",
  id: "...",
  parentId: "...",
  timestamp: "...",
  firstKeptEntryId: string | null,
  reason: "batch" | "jump" | "manual",
  memoryEntryId?: string | null, // pinned chapter_bundle entry id for frozen <book_memory>
  focusEntryId?: string | null,  // pinned reader_focus entry id baked into frozen <book_memory>
}
```

### LLM Output Format (XML-Tagged Markdown, Provider-Agnostic)

A single `generateChapterMemoryBundle(...)` call uses lightweight XML section tags instead of brittle JSON so `[quote](cite:N)`, LaTeX `$...$`, and nested quotes never break across OpenAI / Anthropic / Gemini / compatible proxies:

```xml
<chapter_digest>
<thesis>...</thesis>
<milestone>...</milestone>
<points>
- ...
</points>
<anchors>
- **Term**: brief note
</anchors>
<quotes>
- [exact quote](cite:CHAPTER_INDEX)
</quotes>
</chapter_digest>

<book_ledger>
<arc_summary>...</arc_summary>
<entities>
- **Name** (Ch.1→Ch.4): updated state/definition
</entities>
<open_threads>
- [Ch.3] unresolved question or foreshadowing
</open_threads>
<inferred_focus>
- distilled reader interest from side-thread questions
</inferred_focus>
</book_ledger>
```

Parser guarantees:
- Case-insensitive tag extraction with resilient line parsing.
- `milestones` is **never** trusted to LLM copy-paste; TypeScript merges `prevLedger.milestones` with `{ chapterIndex, chapterTitle, ..., summary: parsed.milestone }` deterministically.
- If a weaker model omits `<book_ledger>`, `prevLedger` is preserved with the new chapter's milestone appended so nothing is lost.
- If `<chapter_digest>` tags are malformed, raw text falls back into `digest.rawFallback` + first sentence as `thesis`.

## Architecture Overview

```text
Guided Spine (session.leafId advances freely without waiting for memory generation)
  bookSnapshot ─► Ch1(s1..s2) ─► Ch2(s1..s2) ─► [guide_window_cut #1] ─► Ch3(s1..s2) ─► Ch4(s1) [leafId]
                        │              │          pins memoryEntryId=M2         │
                        ▼              ▼                                        ▼
  Off-Spine         guideMemory     guideMemory                             guideMemory (async!)
  guideMemory       M1 (Ch1)        M2 (Ch2)                                M3 (Ch3)
  (is_off_spine)    Digest1+Led1    Digest2+Led2                            Digest3+Led3
                                                                            ▲
  Root Off-Spine    guideMemory (parentId: null)                            │
                    F1 (reader_focus: pinnedFocus[], dismissedInferred[])   │
                                                                            │
  Model Context (Epoch #1, while reading Ch4):                              │
    [bookSnapshot]                                                          │
    [<book_memory> frozen from M2 + F1]  ◄── 100% immutable!                │
    [Ch3 full steps...]                  ◄── Ch3 is ALREADY here in full    │
    [Ch4 step 1]                         ◄── 100% Prompt Cache HIT!         │
                                         (M3 is visible in UI immediately,  │
                                          injected only at next window cut) ┘
```

## Rollout Plan

| Phase | Goal | Issues |
|---|---|---|
| **Phase 1: Off-Spine Storage & Session Projection** | Recognize `guideMemory` as off-spine in Rust (`pi_sessions.rs`) and TS (`pi-session.ts`), add structured memory types (`src/types/agent.ts`), epoch-frozen `<book_memory>` projection in `contextBranch` (with legacy `guideRecap` fallback), and mid-epoch focus delta handling. | `01` |
| **Phase 2: Dual-Layer Generator & Prompt Engine** | Replace isolated `recap.ts` with genre-adaptive, context-aware `guide-memory.ts` (single-call Chapter Digest + Rolling Ledger + deterministic milestone merge + side-thread condensation + XML parser with graceful fallback + trivial-chapter detection), and refine `guidedPrompt` memory instructions. | `02` |
| **Phase 3: Non-Blocking Runtime, Controller & State Bridge** | Decouple async `memoryTask` from `prompt()` in `embedded-runtime.ts`, pin `memoryEntryId`/`focusEntryId` on `guide_window_cut` (batch/jump/manual), wire `regenerateChapterMemory`, `refreshBookLedger`, and `updateReaderFocus` through `guide-controller.ts`, `agent-reducer.ts`, `use-guide-bridge.ts`, `use-guide-document.ts`, and `search_guide_history`. | `03` |
| **Phase 4: Chapter Recap Card UI (`GuideChapterDigestCard`)** | Project per-run digests into `GuideDocument` (`guide-document.ts`), render collapsible chapter recap cards inside `GuideChapterGroup` with verified `Citation` links, loading/error retry states, regenerate action, and optional export integration (`guide-export.ts`). | `04` |
| **Phase 5: Book Memory Panel UI, i18n & Domain Docs** | Build `GuideMemoryPanel` from `GuideBar`'s context button (clickable chapter milestones, entities/concepts ledger, open threads, manual Reader Focus CRUD + dismiss/pin inferred focus, rebuild button), complete zh-CN/en i18n, update `CONTEXT.md`, and run full verification. | `05` |

## Issues

| # | Title | Phase | Status | Blocked by |
|---|---|---|---|---|
| 01 | Off-spine `guideMemory` storage in Rust & epoch-frozen `contextBranch` projection in TS | Phase 1 | resolved | — |
| 02 | Genre-adaptive dual-layer memory generator (`ChapterDigest` + `BookMemoryLedger`) & parser | Phase 2 | resolved | 01 |
| 03 | Non-blocking async memory runtime, `GuideController` actions & `GuideDocument` snapshot wiring | Phase 3 | resolved | 01, 02 |
| 04 | Collapsible `GuideChapterDigestCard` in `GuideChapterGroup` with citations & regenerate | Phase 4 | resolved | 03 |
| 05 | Interactive `GuideMemoryPanel` (ledger view + Reader Focus CRUD), i18n & `CONTEXT.md` update | Phase 5 | resolved | 03, 04 |

## Compatibility & Invariants

1. **Prompt Cache invariance:** No background `chapter_bundle` arrival, chapter digest regeneration, or mid-epoch `reader_focus` edit may mutate any message preceding the current turn inside an active sliding-window epoch. Frozen `<book_memory>` headers change **only** on `guide_window_cut` (or `Compaction`).
2. **Non-blocking reading cadence:** Pressing Continue after finishing a chapter never blocks on background `chapter_bundle` generation.
3. **Spoiler-free branch & rollback semantics:** `chapter_bundle` entries are anchored to their finishing spine entry ID; rolling back a chapter, viewing a historical chapter's `sideThread`, or revising an earlier step never leaks digests or ledger state from later chapters.
4. **Sacred user focus notes:** `reader_focus` entries are root-anchored and user-owned; rolling AI ledger updates never overwrite or delete `pinnedFocus` items, and chapter rollbacks preserve them.
5. **Deterministic milestone integrity:** Historical chapter milestones in `BookMemoryLedger` are merged by code rather than re-emitted by the LLM, preventing silent chapter loss on 30–50 chapter books.
6. **Zero JSONL migration & S3 `Sync` safety:** `guideMemory` entries live in the existing Pi Session JSONL as off-spine entries (`is_off_spine_entry`), never move `.leaf`, merge cleanly by entry ID union during `Sync` (ADR `0001-s3-sync.md`), and remain backward-compatible with legacy `guideRecap` entries.
7. **Domain glossary alignment:** Phase 5 updates `CONTEXT.md` to reflect the evolved reader-visible `Chapter recap` and the new `Book memory` concept cleanly.
