# ADR: Guided reading architecture — event-sourced JSONL, GuideDocument, block spans, and three-mode shell

Status: implemented

## Problem

Guided reading originally grew inside the general Agent chat interface (`ChatPanel.tsx` and `embedded-runtime.ts`) with several structural limitations:

- **Mixed persistence & UI coupling**: Guided state (`guideSteps`, `guideMarks`, TOC progress) was derived from whichever Session happened to be open in `ChatPanel`, so switching to an ordinary Q&A Session wiped Book-pane marks and TOC progress.
- **Fragile step representation and extra round-trips**: Steps originally mixed part-based and range-based shapes, queued `guide_step` as a follow-up user turn, and required a separate `read_chapter` round-trip after `guide_step`.
- **Chat-stream friction**: Continue presses injected mechanical user bubbles into a flat chat stream, and multiple Guided sessions per Book fragmented progress and continuity.

## Decision

Guided reading is a first-class, Book-scoped companion workspace built on top of the existing Pi Session JSONL storage with zero migration and full [S3-compatible sync](2026-09-11-s3-sync.md) compatibility:

1. **Single event-sourced persistence truth and canonical Guide**: Pi Session JSONL remains the sole write log (no second storage format). Each Book has one canonical Guided session (legacy multi-guided books remain readable; archive-and-restart lives as a low-frequency escape hatch).
2. **Book-scoped `GuideDocument` & three-mode shell**: Top-level `ReaderMode` is `"reader" | "guide" | "agent"`. A pure projection (`GuideDocument`) bound to the Book's canonical Guided session feeds `GuideWorkspace` (document-first chapter/step layout), `GuideNavRail`, `ReaderView` marks, `TocSidebar` progress, and `PageGuideCard` even when the reader switches to an ordinary Agent Q&A Session. `GuideController` + `AgentTurnRunner` decouple guided orchestration from general chat.
3. **Block-span steps & derived furthest-point `Guide cursor`**: Every step is recorded as a `{ from, to, skim?, part? }` block span (`part` kept for display labels only) on the `guide_step` tool-result message entry. `guide.ts` enforces a typed boundary (`locateGuideStep` / `recordGuideSpan`) so runtime code operates on resolved `GuideSpan`s. Default parts are cut at section-aligned breaks. `Guide cursor` is always derived (never stored) as the furthest step end on the active spine — re-reading an earlier chapter never moves it backward, and it stays strictly independent of the Book's reading position.
4. **Agent-taken inline `guide_step`**: The model advances the guide in the same turn via `guide_step`, which persists `guide` on its tool-result entry and returns inline chapter text (within a safe inline size cap) alongside nearby heading hints so Continue can stop at natural breaks without an extra `read_chapter` round-trip. Behavioral rules (no gaps, no mid-chapter starts, paragraph counting) live in tool descriptions and tool errors rather than prompt prose; retelling guidance fixes content completeness rather than rigid prose/outline formatting.
5. **Derived step images & non-intrusive Book-pane marks**: Step images resolve on the fly from `GuideSpan` into an LRU blob-URL cache (never base64 in JSONL). Book-pane marks use attribute-only styling (`data-litera-guide-step`, color fading) paired with host-layer `PageGuideCard` overlays so Foliate's WebKit pagination and CFIs are never disturbed.

This architecture is extended by [guided sliding context and dual-layer memory](2026-11-26-guided-sliding-context-and-memory.md) and [guided off-spine threads and step revisions](2026-11-28-guided-off-spine-threads-and-revisions.md).

## Alternatives considered

- **Introducing a separate persistence format for Guided reading** — Rejected because it would require data migration and break existing S3 Session Sync.
- **Allowing multiple competing Guided sessions per Book or one session per chapter** — Rejected because it fragments reading progress, Book-pane marks, and cross-chapter continuity.
- **Keeping Guided reading as a mode inside `Agent`/`ChatPanel`** — Rejected because session-bound derivations wiped Book marks whenever the reader opened a regular Q&A session and bloated `ChatPanel`/`embedded-runtime.ts`.
- **Automatic merging of short TOC chapters/sections** — Rejected; the reader or agent explicitly picks multi-chapter block spans instead.
- **Frontend regex/command parsing for "带读第N章 / 第N段" instead of an agent tool** — Rejected because natural phrasings are brittle and frontend parsers cannot inspect TOC/block structure.
- **Queueing `guide_step` as a follow-up user prompt or requiring a separate `read_chapter` turn** — Superseded because it added an extra LLM round-trip and split step rules between prompt prose and UI queues.
- **Allowing arbitrary mid-chapter starts or moving `Guide cursor` backward on re-reads** — Rejected to keep progression unambiguous and monotonic.
- **Prescribing rigid outline-first or prose-only retelling formats** — Rejected after real-book testing in favour of content completeness rules.
- **Injecting margin rails, borders, or dots inside Foliate's iframe DOM** — Rejected because absolute-positioned rails spilled into WebKit column gaps and borders collided visually with blockquotes.
- **Storing step images as base64 in Session JSONL** — Rejected to avoid bloating Session files and S3 Sync payloads.

## Consequences

- **Backwards compatibility**: Legacy Guided sessions (steps on user messages, `LegacyGuideStep` part steps, archived multi-guided books) decode and project into `GuideDocument` without migration.
- **Decoupled reading & guiding**: Guiding never turns the Book's pages and turning pages never moves `Guide cursor`; Reading log `Sitting` time counts identically across `reader`, `guide`, and `agent` modes ([per-device reading log sync](2026-11-03-reading-log-sync.md)).
- **Shared runtime discipline**: New guided features (style/pace controls, export, save-to-note, future TTS or prefetch) plug into `GuideController` and `GuideDocument` without modifying free-form `ChatWorkspace`.
- **Mixed legacy step ordering in Rust summaries**: When a single chapter mixes a legacy part end and a block-range end without the Book open, Rust's `furthest_guide_on_branch` falls back to the newer entry.
