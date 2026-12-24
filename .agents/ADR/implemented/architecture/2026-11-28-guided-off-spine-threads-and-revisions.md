# ADR: Guided off-spine chapter side-threads, in-place step revisions, and monotonic spine

Status: implemented

## Problem

Once `GuideWorkspace` presented Guided reading as a one-chapter-per-screen companion book ([guided reading architecture](2026-10-23-guided-reading-architecture.md)), storing follow-up Q&As and step retries on the linear chat spine (`session.leafId`) caused severe defects:

1. Asking a follow-up question while reviewing an earlier chapter forced the view back to the latest chapter, fed stale or wrong-chapter context, consumed the spine's ~35k working window, and busted spine Prompt Cache.
2. Retrying or editing an earlier follow-up or `Guided step` rewound `session.leafId` via global `< 1/2 >` branching, silently hiding all subsequent chapters, TOC progress, Book-pane marks, and recaps, and risking detaching chapter anchors or shifting paragraph boundaries on unpinned retries.
3. Bare retry icons offered no way to steer *why* a step was re-explained (depth, model, or short instruction).

## Decision

The guided spine (`activeBranch` ending at `session.leafId`) is **strictly monotonic** during normal reading, Q&A, and step revision; follow-up Q&As and single-step re-explanations live as **off-spine JSONL entries** in the same Pi Session file:

1. **Generalized off-spine persistence (`is_off_spine_entry`)**:
   - Rust `src-tauri/src/pi_sessions.rs` treats entries carrying top-level `sideThread`, `stepRevision`, or `guideMemory` as off-spine: `append` writes them to JSONL without overwriting `.leaf`, `load`/`list` resolve the default leaf to the newest spine entry, and `merge_remote_session` (`newest_descendant`) unions all entries by ID during [S3-compatible sync](2026-09-11-s3-sync.md) without letting off-spine entries hijack the spine leaf.
   - TypeScript `branchNavigation` excludes off-spine entries from spine fork groups.
2. **Chapter-scoped `sideThread` (all follow-ups off-spine)**:
   - Every follow-up Q&A attaches to the viewed `GuideChapterRun`'s stable `anchorEntryId` (its first step's spine entry, or `null` pre-guide).
   - Context projection builds `contextBranch(spine[0 .. endOf(run)]) + sideThread(run)` — spoiler-free (excludes later chapters/cuts while keeping the viewed chapter's text intact), with `guide_step` disabled so follow-ups can never move `Guide cursor`.
   - Editing, regenerating, branch-switching, and pruning/compacting inside a side-thread stay strictly local to that chapter's `sideThread`.
3. **In-place `stepRevision` with pinned spans & intent controls**:
   - Re-explaining any committed `Guided step` runs off-spine (`stepRevision: { targetAnchorId, revisionId, pace?, styleOverride?, modelId? }`), locking the step's exact `from..to` block span and projecting spoiler-free context `contextBranch(spine[0 .. before(step)])` with earlier active revisions substituted.
   - `GuideDocument` aggregates original + revisions into `step.revisions[]` with semantic labels (`原版`, `深入`, model/instruction) and exposes the active revision uniformly to `PageGuideCard`, export, save-to-note, search, and side-threads. Revising a step in a summarized chapter triggers background memory refresh ([guided sliding context and dual-layer memory](2026-11-26-guided-sliding-context-and-memory.md)).
4. **Restricted spine rewinds & chapter actions**:
   - Uncommitted failed tail attempts render as a compact Tip Recovery Bar (`重试` / `换模型重试` / `放弃`) with no `< 1/2 >` branch switcher.
   - Spine truncation is permitted **only** via (a) tip-only **Undo latest step** (`step.isLatestStep`, rewinds 1 turn to re-pick span) and (b) a confirmation-gated explicit **Rollback to chapter** action stating how many subsequent chapters will be hidden. Non-destructive chapter re-reads create a new pass folded under a per-chapter pass switcher.

## Alternatives considered

- **Appending follow-up Q&As linearly on the guided spine** — Rejected because it forced chapter jumps, polluted spine context and Prompt Cache, fed wrong-chapter context on historical questions, and caused Q&A edits to hide later chapters.
- **Global spine-rewind retry (`session.leafId = target.id` + `< 1/2 >` branch switcher) for historical steps** — Rejected because single-chapter rendering made downstream truncation invisible, risked detaching `run.anchorEntryId` side-threads, and allowed unpinned retries to drift across paragraph boundaries.
- **Exposing `guide_step` inside chapter side-threads** — Rejected so follow-up questions can never accidentally advance `Guide cursor`; progression runs exclusively through guided controls onto the spine.
- **Rewriting spine entries on retry or adding per-side-thread sidecar files** — Rejected to keep JSONL append-only, zero-migration, and S3-Sync-safe (defaulting active side-thread/revision choice to newest entry requires no extra sidecar files).
- **Bare blind retries without intent controls** — Rejected in favour of an intentful Re-explain Popover (`pace`, optional model override, one-line `styleOverride`) with readable version labels.

## Consequences

- **Guaranteed invariants**: No follow-up question or single-step revision can ever move `session.leafId`, alter `Guide cursor`, or detach a chapter's `sideThread` anchor.
- **Zero migration & legacy compatibility**: Legacy inline follow-up turns on the spine project chronologically into their owning `GuideChapterRun.sideThreads`, and historical spine branches remain readable without data loss.
- **Cross-chapter recall**: `search_guide_history` indexes both spine retellings/digests and chapter side-threads, while `read_chapter`/`search_in_book` remain available inside side-threads when the reader explicitly asks about another chapter.
- **S3 Sync safety**: Off-spine edits/revisions on one device union cleanly with spine progress on another device without rewinding either device's `Guide cursor`.
