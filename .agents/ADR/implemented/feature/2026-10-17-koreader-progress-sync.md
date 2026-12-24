# ADR: Opt-in KOReader progress sync via the kosync protocol

Status: implemented

## Problem

Readers who switch between Litera and e-ink devices running KOReader (or a self-hosted BookOrbit server) had to manually find their page in both directions, because Litera's reading position only synced across Litera installations via S3.

## Decision

Litera implements the open **kosync** client protocol in `src-tauri/src/kosync.rs` and `src/lib/xpointer.ts`, supporting any kosync-compatible Progress Server (KOReader's public server, self-hosted `koreader-sync-server`, BookOrbit, etc.) independently of [S3-compatible sync](../architecture/2026-09-11-s3-sync.md):

- **Scope**: Opt-in, off by default, reading progress only (no annotations). Uses its own `device_id` and local `kosync_config.json` (storing `md5(password)` as `userKey` rather than the raw password; never synced).
- **Document matching**: Computes KOReader's binary partial-MD5 on demand in Rust directly from `book.epub` (reads at most 12 KiB across offsets `1024 << (2*i)` for `i = -1..10`). Nothing is cached on `BookRecord` or the S3 Manifest; uncached books are skipped.
- **CREngine XPointer conversion**: Pure clean-room TypeScript module `src/lib/xpointer.ts` converts between DOM Ranges (via foliate-js CFI resolution) and CREngine XPointers (`/body/DocFragment[n]/...`, matching CREngine's 1-based spine indexing). Falls back to percentage on unresolved pulls and chapter-start XPointer on unconvertible pushes.
- **Cadence and conflict handling**: Pushes debounced (~10 s) after actual position moves and flushes on book/window close (deduplicating identical `(xpointer, roundedPercentage)` pairs). Pulls once on book open and **asks the reader before jumping** whenever a remote record has `device_id !== ours`, `timestamp > local positionUpdatedAt`, and `>0.1%` difference. Accepted jumps go through the standard position write path so S3 Sync propagates them to other Litera devices.

## Alternatives considered

- **Syncing annotations/highlights over KOReader Sync** — Rejected because kosync has no annotation channel (BookOrbit highlight sync uses a private plugin API).
- **Pushing percentage only without XPointer** — Rejected because KOReader restores EPUB positions via `GotoXPointer`.
- **Caching partial-MD5 on `BookRecord` or the Sync Manifest** — Rejected because on-demand hashing reads at most 12 KiB and avoids backfill or Manifest schema changes.
- **KOReader's "filename" matching mode** — Rejected/out of scope; binary partial-MD5 matches verbatim EPUB files reliably across servers.
- **Silently jumping to newer remote positions on open** — Rejected in favour of an explicit confirmation prompt so local progress is never lost without consent.
- **Copying BookOrbit's XPointer implementation** — Explicitly disallowed due to BookOrbit's AGPL-3.0 license; `xpointer.ts` is clean-room.
- **Periodic polling while reading or in-app account registration (`/users/create`)** — Rejected/out of scope; users register on their Progress Server and pulls happen on open.

## Consequences

- Works uniformly across desktop and Android ([Android via Tauri 2](../architecture/2026-10-18-android-via-tauri.md)) and composes cleanly with S3 Sync via the normal position write path.
- Books whose EPUB bytes differ from the copy on the Progress Server (e.g., re-packaged files) will not match under binary partial-MD5 and are silently skipped.
- Network errors retry silently on subsequent triggers, 404/`{}` responses skip silently, and 401 surfaces as an invalid-credentials status line in Settings without interrupting reading.
- Any future changes to `xpointer.ts` must preserve clean-room provenance (no AGPL-3.0 code copied).
