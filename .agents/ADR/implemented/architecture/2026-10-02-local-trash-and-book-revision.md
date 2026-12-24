# ADR: Local recoverable Trash and book-level revision timestamp

Status: implemented

## Problem

Deleting a Book moved its directory into `books/.trash/` while irreversibly deleting its assistant Sessions via `remove_book_sessions`, with no user-facing recovery path or retention policy. Furthermore, the Sync Manifest had no Book-level revision timestamp: metadata edits had to compete against reading-position timestamps, and any Book restored from local Trash was immediately re-deleted on the next Sync by its own Tombstone.

## Decision

Book deletions are staged locally in `books/.trash/` for a 30-day retention window (`TRASH_TTL_SECS`) and never synced:

- Each trash entry stores the book directory (`.trash/<bookId>-<operationId>/`), its staged Sessions (`.trash/<bookId>-<operationId>.sessions/`), and a JSON descriptor holding the `BookRecord` snapshot, `deletedAt`, `origin` (`"local"` | `"sync"`), staged Sessions name, and byte size.
- Crash recovery (`recover_staged_deletions`) ignores `.sessions` entries and skips any entry that carries a descriptor (those belong to the Trash UI, not interrupted deletes).
- Only `origin: "local"` entries can be restored; `origin: "sync"` entries (deleted by a remote Tombstone) are listed as purge-only.
- `BookRecord` and `SyncedBook` carry an explicit `updatedAt` / `bookUpdatedAt` bumped on metadata edits, curation edits, and Restore — never on reading-position or annotation writes. In `src/lib/sync-merge.ts`, a Book whose `bookUpdatedAt > deletedAt` is a **revival** that keeps the Book and discards the Tombstone. The TypeScript merge engine is the sole owner of revival policy; Rust applies the merged result.

This decision extends [S3-compatible sync](2026-09-11-s3-sync.md) and was later refined for `readingStatus` by [reading status lifecycle](../feature/2026-10-12-reading-status-lifecycle.md) (which gave status its own `statusUpdatedAt`).

## Alternatives considered

- **Per-field metadata timestamps/envelopes** — Rejected for general metadata (title, author, star) to keep the Manifest compact; concurrent edits to different metadata fields of the same Book remain last-writer-wins under `bookUpdatedAt` (only `readingStatus` was later split out in [reading status lifecycle](../feature/2026-10-12-reading-status-lifecycle.md)).
- **Allowing Restore on `origin: "sync"` trash entries** — Rejected because the next Sync would immediately re-delete the Book from the remote Tombstone.
- **Deriving deletion timestamps from `operationId` or filesystem mtime** — Rejected because `operationId` carries a trailing hex counter and is not reliably parseable; mtime is used only as a fallback for descriptor-less crash remnants.
- **Re-implementing revival policy in Rust** — Rejected so merge and revival rules exist in one pure TypeScript engine (`src/lib/sync-merge.ts`) rather than two diverging implementations.
- **Storing `updatedAt` only in `sync-state.json`** — Rejected so the revision timestamp travels directly with `BookRecord` across storage, restore, and export boundaries.

## Consequences

- Restoring a locally deleted Book brings back its EPUB, cover, reading position, Annotations, and Sessions, revokes the local Tombstone, and bumps `bookUpdatedAt` so Sync converges on the revived Book.
- Older Manifests lacking `bookUpdatedAt` fall back to `bookActivityTimestamp` during merge; a downgraded client may drop `bookUpdatedAt` on its next upload.
- Concurrent edits to two different general metadata fields (e.g., title on device A and star on device B) remain last-writer-wins by `bookUpdatedAt`.
- Expired trash entries are purged automatically past `TRASH_TTL_SECS`, keeping disk usage bounded while preserving a 30-day local safety net.
