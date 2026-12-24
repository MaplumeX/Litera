# ADR: Always-present reading status lifecycle with independent sync timestamp

Status: implemented

## Problem

Reading status originally shipped as an optional manual curation field (absent by default, distinct from `unread`, and sharing `bookUpdatedAt` with metadata edits). Most Books never received a status, "unset" vs "unread" confused readers, Continue reading disagreed with the Reading filter, readers had no way to pause a Book or mark it finished at the last page, and automatic status transitions would have clobbered concurrent title/author edits across devices.

## Decision

Every Book always carries one stored `ReadingStatus` (`"unread" | "reading" | "paused" | "finished"`), never absent and never computed on read:

- **Initialization and backfill**: Importing a Book sets `unread`. On load (and for sync placeholders lacking a status), legacy records are backfilled once from `lastFraction` (`0`/absent → `unread`, `>= FINISH_FRACTION` (`0.98`) → `finished`, otherwise → `reading`) with **no** `statusUpdatedAt`.
- **Automatic start, confirmation-gated finish**: `mark_book_started(bookId)` atomically moves `unread` or `paused` to `reading` in Rust on the first relocate whose fraction moves away from the restored position (merely opening or re-paginating never counts). Reaching `>= 0.98` offers a non-modal "Mark as finished" prompt at most once per open; the app never sets `finished` automatically. The reader can override any status at any time.
- **Continue reading alignment**: Continue reading displays strictly `readingStatus === "reading"` Books ordered by `lastOpenedAt`.
- **Independent sync timestamp and commutative merge**: `BookRecord` and Manifest `metadata` carry `statusUpdatedAt` right beside `readingStatus` (so older clients preserve the pair during metadata spread). Status writes bump `statusUpdatedAt` and never `updatedAt`/`bookUpdatedAt`. In `mergeBooks`:
  1. Both sides timestamped → newer `statusUpdatedAt` wins.
  2. One side timestamped → timestamped side wins (explicit choice beats backfill).
  3. Neither timestamped → furthest rank wins (`unread < reading = paused < finished`; ties keep the `bookUpdatedAt`-newer side).

This refines [local trash and book revision timestamps](../architecture/2026-10-02-local-trash-and-book-revision.md) and [S3-compatible sync](../architecture/2026-09-11-s3-sync.md), and supplies `statusUpdatedAt` for finished-book counts in [per-device reading log sync](../architecture/2026-11-03-reading-log-sync.md).

## Alternatives considered

- **Keeping an optional "unset" status and purely manual curation** — Rejected because empty status tabs and a hover-only "+ Status" placeholder forced unnecessary manual upkeep and diverged from Continue reading.
- **Automatically marking Books `finished` at `0.98`** — Rejected because readers may flip to endnotes/appendices or stop before epilogues; finishing requires explicit reader confirmation.
- **Sharing `bookUpdatedAt` for status writes** — Rejected because automatic transitions on page turns would routinely overwrite concurrent metadata edits on other devices.
- **Computing auto-start transitions from frontend state** — Rejected in favour of an atomic Rust command (`mark_book_started`) checking stored status directly.
- **Deriving status dynamically from `lastFraction`, or tracking `startedAt`/`finishedAt` history and re-read counts** — Rejected/out of scope so status stays explicitly user-overridable while leaving history as a clean additive extension.

## Consequences

- Rust keeps `reading_status` as `Option` on the wire for backwards-compatible deserialization of older `library.json` and Manifest files, normalizing every record to `Some` on load/creation.
- A status edit on device A and a title/author edit on device B both survive Sync without clobbering each other.
- Backfilled `finished` statuses have no `statusUpdatedAt`, so period-scoped stats count them only under "all time" until explicitly changed.
- Re-marking a Book as finished updates `statusUpdatedAt` (moving its finished date); re-read history is not tracked.
