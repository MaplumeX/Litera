import type { AnnotationsFile } from "@/types/library";

/**
 * Sync merge engine — pure functions, no I/O.
 *
 * Merges the local Manifest with the remote Manifest: annotations union by id,
 * reading position newest-wins, tombstones suppress deletions for 30 days, and
 * diverged data unions rather than clobbers.
 */
// Merge tie-breakers and revival order must stay commutative across devices.
// See ADR 2026-09-11-s3-sync and ADR 2026-10-02-local-trash-and-book-revision.

export const MANIFEST_SCHEMA_VERSION = 1;

/** Tombstones older than this no longer suppress and may be purged. */
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type DeviceId = string;

export interface BookMetadataSync {
  title: string;
  author: string;
  /**
   * The Book's Reading status. Ordered by its own `statusUpdatedAt`, not by
   * `bookUpdatedAt` like the rest of the metadata — see `mergeStatus`.
   */
  readingStatus?: string;
  /** Absent on a status backfilled from progress. */
  statusUpdatedAt?: string;
  [key: string]: unknown;
}

export interface ReadingPositionSync {
  /** Explicit recorded timestamp — never derived from file mtime. */
  updatedAt: string;
  deviceId: DeviceId;
  fraction: number;
  cfi: string;
}

export interface SyncedBook {
  metadata: BookMetadataSync;
  position: ReadingPositionSync | null;
  annotations: AnnotationsFile;
  annotationsUpdatedAt: string;
  fileRevision: string | null;
  coverRevision: string | null;
  /**
   * Last edit to the record itself (metadata, curation, Restore). Absent on
   * manifests written by older versions, which fall back to position and
   * annotation activity — exactly what the old merge used.
   */
  bookUpdatedAt?: string;
}

export type TombstoneKind = "book" | "annotation";

export interface Tombstone {
  kind: TombstoneKind;
  bookId: string;
  /** Present for annotation tombstones only. */
  annotationId?: string;
  deviceId: DeviceId;
  deletedAt: string;
}

export interface PreferenceEnvelope<T = Record<string, unknown>> {
  updatedAt: string;
  deviceId: DeviceId;
  data: T;
}

export interface SyncManifest {
  schemaVersion: number;
  books: Record<string, SyncedBook>;
  tombstones: Tombstone[];
  /** Written only by older clients: app preferences are per-device now. */
  preferences: PreferenceEnvelope | null;
  /** Written only by older clients: LLM provider settings are per-device now. */
  provider: PreferenceEnvelope | null;
}

export interface LocalSyncState {
  deviceId: DeviceId;
  manifest: SyncManifest;
  /** Snapshot of "now" so merge outcomes are stable within one sync pass. */
  now: string;
}

function emptyManifest(): SyncManifest {
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    books: {},
    tombstones: [],
    preferences: null,
    provider: null,
  };
}

function randomDeviceId(): DeviceId {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Deterministic fallback for environments without randomUUID.
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
}

export function createLocalManifestState(): LocalSyncState {
  return {
    deviceId: randomDeviceId(),
    manifest: emptyManifest(),
    now: new Date().toISOString(),
  };
}

function maxTime(a: string, b: string): string {
  return a >= b ? a : b;
}

function bookActivityTimestamp(book: SyncedBook): string {
  const positionTime = book.position?.updatedAt ?? "";
  return maxTime(positionTime, book.annotationsUpdatedAt);
}

/**
 * The revision a book's metadata is ordered by, and the one compared against
 * an active book Tombstone to decide whether the book is a revival. Prefers
 * the explicit `bookUpdatedAt`; a manifest from before that field existed
 * falls back to reading activity so its behaviour is unchanged.
 */
function bookRevision(book: SyncedBook): string {
  return book.bookUpdatedAt && book.bookUpdatedAt.length > 0
    ? book.bookUpdatedAt
    : bookActivityTimestamp(book);
}

/**
 * Newest position wins; ties break by the greater device id so both
 * merging orders pick the same winner.
 */
function mergePosition(
  local: ReadingPositionSync | null,
  remote: ReadingPositionSync | null,
): ReadingPositionSync | null {
  if (!local) return remote;
  if (!remote) return local;
  if (local.updatedAt > remote.updatedAt) return local;
  if (remote.updatedAt > local.updatedAt) return remote;
  return local.deviceId >= remote.deviceId ? local : remote;
}

function isTombstoneActive(tombstone: Tombstone, now: string): boolean {
  const deletedAt = Date.parse(tombstone.deletedAt);
  const nowMs = Date.parse(now);
  if (Number.isNaN(deletedAt) || Number.isNaN(nowMs)) return true;
  return nowMs - deletedAt < TOMBSTONE_TTL_MS;
}

function activeTombstoneKey(
  tombstone: Tombstone,
  now: string,
): { bookId: string; annotationId: string } | null {
  if (tombstone.kind !== "annotation" || !tombstone.annotationId) return null;
  if (!isTombstoneActive(tombstone, now)) return null;
  return { bookId: tombstone.bookId, annotationId: tombstone.annotationId };
}

/**
 * The active book Tombstone naming this book, if any. A book newer than its
 * Tombstone is a revival rather than a deletion, so callers compare
 * `bookRevision(book)` against the returned tombstone's `deletedAt`.
 */
function activeBookTombstone(
  tombstones: Tombstone[],
  bookId: string,
  now: string,
): Tombstone | undefined {
  return tombstones.find(
    (tombstone) =>
      tombstone.kind === "book" &&
      tombstone.bookId === bookId &&
      isTombstoneActive(tombstone, now),
  );
}

/**
 * A total order on values that differ only in content, so a tie between two
 * equally-timestamped copies resolves the same way on every device.
 */
function stableKey(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : item,
  );
}

interface AnnotationLike {
  id: string;
  cfi: string;
  createdAt: string;
  updatedAt?: string;
}

/** An annotation's revision: its last edit, or its creation. */
function annotationRevision(item: AnnotationLike): string {
  return item.updatedAt ?? item.createdAt;
}

/** Whether `a` should win over `b`: newer revision, then content order. */
function annotationWins(a: AnnotationLike, b: AnnotationLike): boolean {
  const left = annotationRevision(a);
  const right = annotationRevision(b);
  if (left !== right) return left > right;
  return stableKey(a) > stableKey(b);
}

function mergeByNewestRevision<T extends AnnotationLike>(
  local: T[],
  remote: T[],
): Map<string, T> {
  const merged = new Map<string, T>();
  for (const item of [...local, ...remote]) {
    const existing = merged.get(item.id);
    if (!existing || annotationWins(item, existing)) {
      merged.set(item.id, item);
    }
  }
  return merged;
}

function filterTombstoned<T extends { id: string }>(
  items: Map<string, T>,
  bookId: string,
  tombstones: Tombstone[],
  now: string,
): Map<string, T> {
  const suppressed = new Set(
    tombstones
      .map((tombstone) => activeTombstoneKey(tombstone, now))
      .filter((key): key is { bookId: string; annotationId: string } => key !== null)
      .filter((key) => key.bookId === bookId)
      .map((key) => key.annotationId),
  );
  for (const id of suppressed) items.delete(id);
  return items;
}

/**
 * One annotation per CFI: two devices marking the same spot create two ids,
 * which the stored file cannot hold. The newer one (then the lower id) wins
 * on every device alike.
 */
function dedupeByCfi<T extends AnnotationLike>(items: Map<string, T>): T[] {
  const byCfi = new Map<string, T>();
  for (const item of items.values()) {
    const existing = byCfi.get(item.cfi);
    if (
      !existing ||
      annotationRevision(item) > annotationRevision(existing) ||
      (annotationRevision(item) === annotationRevision(existing) && item.id < existing.id)
    ) {
      byCfi.set(item.cfi, item);
    }
  }
  return [...items.values()].filter((item) => byCfi.get(item.cfi) === item);
}

function mergeAnnotations(
  local: AnnotationsFile,
  remote: AnnotationsFile,
  bookId: string,
  tombstones: Tombstone[],
  now: string,
): AnnotationsFile {
  const highlights = filterTombstoned(
    mergeByNewestRevision(local.highlights, remote.highlights),
    bookId,
    tombstones,
    now,
  );
  const bookmarks = filterTombstoned(
    mergeByNewestRevision(local.bookmarks, remote.bookmarks),
    bookId,
    tombstones,
    now,
  );
  return {
    schemaVersion: Math.max(local.schemaVersion ?? 1, remote.schemaVersion ?? 1),
    highlights: dedupeByCfi(highlights),
    bookmarks: dedupeByCfi(bookmarks),
  };
}

/** How far along a status is; ranks the untimestamped (backfilled) case. */
const STATUS_RANK: Record<string, number> = {
  unread: 0,
  reading: 1,
  paused: 1,
  finished: 2,
};

/**
 * Pick the Reading status, independently of the metadata ordering, so a
 * status change on one device and a title edit on another both survive:
 *
 * 1. Both timestamped: the newer status wins.
 * 2. One timestamped: it wins — a reader's choice (or an automatic
 *    transition) beats a backfill.
 * 3. Neither: the further-along status wins, so two devices that backfilled
 *    from different local progress converge. Ties fall back to the
 *    metadata-newer side.
 *
 * Every rule ends in a value comparison, so both merge orders agree.
 */
function mergeStatus(
  local: BookMetadataSync,
  remote: BookMetadataSync,
  localRevision: string,
  remoteRevision: string,
): Pick<BookMetadataSync, "readingStatus" | "statusUpdatedAt"> {
  const pick = (side: BookMetadataSync) => ({
    readingStatus: side.readingStatus,
    statusUpdatedAt: side.statusUpdatedAt,
  });
  if (!local.readingStatus) return pick(remote);
  if (!remote.readingStatus) return pick(local);
  const localTime = local.statusUpdatedAt ?? "";
  const remoteTime = remote.statusUpdatedAt ?? "";
  if (localTime !== remoteTime) {
    // Covers rules 1 and 2: an absent timestamp sorts before any real one.
    return pick(localTime > remoteTime ? local : remote);
  }
  const localRank = STATUS_RANK[local.readingStatus] ?? 0;
  const remoteRank = STATUS_RANK[remote.readingStatus] ?? 0;
  if (localRank !== remoteRank) return pick(localRank > remoteRank ? local : remote);
  if (localRevision !== remoteRevision) {
    return pick(localRevision > remoteRevision ? local : remote);
  }
  return pick(local.readingStatus >= remote.readingStatus ? local : remote);
}

/** The parts of a book whose winner `mergeBooks` picks as a whole. */
function recordContent(book: SyncedBook) {
  return {
    metadata: book.metadata,
    fileRevision: book.fileRevision ?? null,
    coverRevision: book.coverRevision ?? null,
  };
}

function mergeBooks(
  bookId: string,
  local: SyncedBook,
  remote: SyncedBook,
  tombstones: Tombstone[],
  now: string,
): SyncedBook {
  // Metadata edits are ordered by the book's own revision, not by reading
  // activity: a metadata change that no page turn accompanies must still win.
  const localRevision = bookRevision(local);
  const remoteRevision = bookRevision(remote);
  // Equal revisions (say, neither side ever edited the record) still need
  // one winner both merge orders agree on, or each device keeps its own copy
  // and the Manifest flips between them on every upload.
  const localNewer =
    localRevision !== remoteRevision
      ? localRevision > remoteRevision
      : stableKey(recordContent(local)) >= stableKey(recordContent(remote));
  const [newerMetadata, olderMetadata] = localNewer
    ? [local.metadata, remote.metadata]
    : [remote.metadata, local.metadata];
  // Only an explicit timestamp is carried forward, so a manifest from an
  // older version keeps falling back to activity on the next merge instead of
  // freezing that activity as an edit time.
  const mergedBookUpdatedAt = maxTime(local.bookUpdatedAt ?? "", remote.bookUpdatedAt ?? "");
  const metadata: BookMetadataSync = {
    ...olderMetadata,
    ...newerMetadata,
    ...mergeStatus(local.metadata, remote.metadata, localRevision, remoteRevision),
  };
  // Keep absent fields absent rather than present-and-undefined.
  if (metadata.readingStatus === undefined) delete metadata.readingStatus;
  if (metadata.statusUpdatedAt === undefined) delete metadata.statusUpdatedAt;
  return {
    metadata,
    position: mergePosition(local.position, remote.position),
    annotations: mergeAnnotations(
      local.annotations,
      remote.annotations,
      bookId,
      tombstones,
      now,
    ),
    annotationsUpdatedAt: maxTime(local.annotationsUpdatedAt, remote.annotationsUpdatedAt),
    fileRevision: localNewer ? local.fileRevision ?? remote.fileRevision : remote.fileRevision ?? local.fileRevision,
    coverRevision: localNewer ? local.coverRevision ?? remote.coverRevision : remote.coverRevision ?? local.coverRevision,
    bookUpdatedAt: mergedBookUpdatedAt === "" ? undefined : mergedBookUpdatedAt,
  };
}

function mergeTombstones(
  local: Tombstone[],
  remote: Tombstone[],
  now: string,
): Tombstone[] {
  const byKey = new Map<string, Tombstone>();
  const keyOf = (tombstone: Tombstone) =>
    tombstone.kind === "book"
      ? `book:${tombstone.bookId}`
      : `annotation:${tombstone.bookId}:${tombstone.annotationId}`;
  for (const tombstone of [...local, ...remote]) {
    const key = keyOf(tombstone);
    const existing = byKey.get(key);
    if (!existing || tombstone.deletedAt > existing.deletedAt) {
      byKey.set(key, tombstone);
    }
  }
  return [...byKey.values()].filter((tombstone) => isTombstoneActive(tombstone, now));
}

function mergeEnvelope<T>(
  local: PreferenceEnvelope<T> | null,
  remote: PreferenceEnvelope<T> | null,
): PreferenceEnvelope<T> | null {
  if (!local) return remote;
  if (!remote) return local;
  if (local.updatedAt > remote.updatedAt) return local;
  if (remote.updatedAt > local.updatedAt) return remote;
  return local.deviceId >= remote.deviceId ? local : remote;
}

/**
 * Merge two Manifests into the converged state both devices should adopt.
 * The merge is commutative: mergeManifests(a, b) equals mergeManifests(b, a).
 *
 * A book an active Tombstone names is dropped — unless the book's own
 * revision is newer than the Tombstone, in which case the book is a revival
 * and the Tombstone is discarded (Restore on one device must not be undone by
 * the other device's stale deletion).
 */
export function mergeManifests(
  a: SyncManifest,
  b: SyncManifest,
  now: string,
): SyncManifest {
  const tombstones = mergeTombstones(a.tombstones ?? [], b.tombstones ?? [], now);

  const bookIds = new Set([...Object.keys(a.books ?? {}), ...Object.keys(b.books ?? {})]);
  const books: Record<string, SyncedBook> = {};
  const revivedBookIds = new Set<string>();
  for (const bookId of bookIds) {
    const local = a.books?.[bookId];
    const remote = b.books?.[bookId];
    const book = local && remote
      ? mergeBooks(bookId, local, remote, tombstones, now)
      : (local ?? remote)!;
    const tombstone = activeBookTombstone(tombstones, bookId, now);
    if (tombstone) {
      if (bookRevision(book) > tombstone.deletedAt) {
        revivedBookIds.add(bookId);
      } else {
        continue;
      }
    }
    books[bookId] = book;
  }

  return {
    schemaVersion: Math.max(a.schemaVersion ?? 1, b.schemaVersion ?? 1),
    books,
    tombstones: tombstones.filter(
      (tombstone) =>
        !(tombstone.kind === "book" && revivedBookIds.has(tombstone.bookId)),
    ),
    preferences: mergeEnvelope(a.preferences ?? null, b.preferences ?? null),
    provider: mergeEnvelope(a.provider ?? null, b.provider ?? null),
  };
}
