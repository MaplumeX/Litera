# ADR: Per-device reading logs synced outside the Manifest

Status: implemented

## Problem

Litera only stored latest-value book state (`lastOpenedAt`, `lastFraction`, `statusUpdatedAt`), so readers had no record of reading time or cross-device totals. A reading log only ever grows, whereas the Sync Manifest is rewritten whole on every Sync pass, and multi-device log files would risk merge complexity if combined into a single mutable object.

## Decision

Each device records its own append-oriented Reading log of Sittings at `<root>/reading-log/<deviceId>.json` (using the persisted `SyncState.device_id`), and Reading stats are always derived on read in `src/lib/reading-stats.ts` rather than stored as pre-aggregated totals.

For Sync, each device uploads only its own log to `litera/stats/<deviceId>.json` when its content hash changes, lists the `litera/stats/` prefix to download other devices' logs into `<root>/reading-log/` when their etag changes, and sums all logs when rendering stats. Because only a log's own device writes it, logs never merge and never conflict.

This decision builds on [S3-compatible sync](2026-09-11-s3-sync.md) (reusing its Sync Backend and plaintext posture) and reads `statusUpdatedAt` from [reading status lifecycle](../feature/2026-10-12-reading-status-lifecycle.md) to count finished books per period.

## Sitting time contract

`SittingTracker` (`src/lib/sitting-tracker.ts`) owns the active-time rules shared by desktop and mobile:

- Active time counts while a Book is open, the window is visible, and activity arrives (user relocates, pointer/key/wheel input in reader or chat, or 15-second heartbeats during TTS playback and assistant streaming; restoring relocates and re-pagination do not count). Reading, Guide, and Agent modes all count and record `mode` on each Sitting.
- `IDLE_CAP_MS = 180_000`: gaps between activities credit `min(gap, IDLE_CAP_MS)`; gaps exceeding the cap, closing the Book, or crossing local midnight end the Sitting so every Sitting belongs to one local date (stored with its UTC offset).
- While the window is hidden, nothing is credited; returning within `IDLE_CAP_MS` resumes the same Sitting, and returning later starts a new one.
- `MIN_SITTING_SECONDS = 30`: shorter Sittings are never written (at 60-second checkpoints or on end), leaving no trace for quick lookups.

## Alternatives considered

- **Storing Reading logs inside the Sync `Manifest`** — Rejected because the log grows unbounded while the Manifest is rewritten whole on every Sync pass.
- **Tracking log sync state inside `sync-state.json` (`SyncState`)** — Rejected because `SyncState` rejects unknown fields, so adding a field there would break an older build after a downgrade; log sync state lives in its own `reading-log-sync.json`.
- **Storing `readingStatsEnabled` in `preferences.json`** — Rejected for the same unknown-field downgrade hazard (would reset older builds' settings); stored per-device in `localStorage` (`litera.readingStatsEnabled`, default on).
- **Pre-aggregating totals or tracking page-count metrics** — Rejected because stats are cleanly derivable from Sittings and reflowable EPUB page counts shift with font and window size.
- **Third-party chart libraries and gamification (badges, goals, reminders)** — Rejected in favour of hand-written SVG/CSS charts and a calm, non-gamified stats view.

## Consequences

- **Plaintext privacy disclosure**: Logs travel in plaintext on the Sync Backend like all other synced objects ([S3-compatible sync](2026-09-11-s3-sync.md)). Because a reading timeline is more sensitive than a shelf, the first-enable disclosure names it explicitly, and existing Sync users receive a one-time notice on first log upload pointing to the setting that disables recording.
- **Disabling recording**: Turning recording off stops new recording and uploads; already-uploaded log objects remain on the Sync Backend (clearing/exporting is out of scope).
- **Book deletions and Tombstones**: Deleting a Book never touches Reading logs and Tombstones do not apply to them; deleted Books stay in totals under the title snapshot stored in the log. Content-derived Book ids keep totals continuous across re-imports.
- **Lost data directory**: A device that loses its local data directory gets a new `deviceId`; its previous log stays on the Sync Backend and downloads as another device's log, preserving past reading time.
- **Fault isolation and corrupt files**: A log sync failure never fails a Sync pass (retried next pass). Unknown `schemaVersion` or corrupt logs from other devices are skipped with a warning; a corrupt local log is set aside and recreated so recording never blocks reading.
- **Backend changes**: `reading-log-sync.json` resets alongside other per-object sync state when endpoint, region, or bucket changes so the new Sync Backend receives this device's log.
