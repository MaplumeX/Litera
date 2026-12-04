export type AgentStatus =
  | "idle"
  | "loadingBook"
  | "bookReady"
  | "prompting"
  | "error";

export interface AgentError {
  scope: string;
  message: string;
  recoverable: boolean;
  requestId?: string;
  bookId?: string;
  sessionId?: string;
  promptId?: string;
}

/** A Guided session reads the Book to the reader; fixed at creation. */
export type SessionKind = "guided";

/** A block (Markdown paragraph) of a chapter, at one end of a guided step. */
export interface GuidePosition {
  chapterIndex: number;
  chapterTitle?: string;
  /** 0-based block of the chapter (see `BookTocEntry.blocks`). */
  block: number;
  /** The block's opening text when the step was sent, to find it again if the blocks shift. */
  snippet?: string;
  /**
   * The 1-based paragraph (see `isGuideParagraph`) the reader sees at this end
   * of a step: as `from`, the first at or after `block`; as `to`, the last
   * at or before it. Absent on steps recorded before it was kept.
   */
  paragraph?: number;
}

/** A reader's selection to guide up to. */
export interface GuideSelection {
  text: string;
  /** The text of the page's paragraph the selection ends in. */
  paragraph?: string;
  chapterHref?: string;
}

/**
 * One guided step: the blocks `from` to `to` (inclusive), possibly across
 * chapters. Taken by the assistant with `guide_step` and persisted as `guide`
 * on that tool result's entry; the furthest block the steps on the active
 * branch reached is the Guide cursor.
 */
export interface GuideStep {
  from: GuidePosition;
  to: GuidePosition;
  /**
   * For the step's label only, never to find it: the step is part `index` of
   * `from`'s chapter cut into `total` parts, as the chapter was cut when the
   * step was taken.
   */
  part?: { index: number; total: number };
}

/**
 * A guided step as Sessions recorded it before steps were block ranges (on
 * the user message entry): part `part` of a chapter cut into `totalParts`
 * (a skim: `part` to the chapter's end). Read, never written.
 */
export interface LegacyGuideStep {
  chapterIndex: number;
  chapterTitle?: string;
  part: number;
  totalParts: number;
  skim?: true;
}

/** A guided step as a Session recorded it. */
export type RecordedGuideStep = GuideStep | LegacyGuideStep;

export function isLegacyGuideStep(step: RecordedGuideStep): step is LegacyGuideStep {
  return !("from" in step);
}

/** Optional explanation depth/pace override for a single Guided step. */
export type GuideStepPace = "standard" | "compact" | "deep";

/** First-class per-step options injected cleanly by `GuideController`. */
export interface GuideStepOptions {
  pace?: GuideStepPace;
  styleOverride?: string;
}

/**
 * What a reader's message in a Guided session asks of the guide: Continue
 * (no `step`; the assistant picks where the step ends) or a step the reader
 * picked. It is not a step itself; the assistant takes it with `guide_step`.
 */
export interface GuideRequest {
  step?: RecordedGuideStep;
  pace?: GuideStepPace;
  styleOverride?: string;
}

export interface AgentSessionSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  systemPrompt?: string;
  kind?: SessionKind;
  /** Guided sessions: the step that reached the Guide cursor, absent before the first step. */
  guide?: RecordedGuideStep;
  /** True when the session was archived (e.g. a superseded Guided session). */
  archived?: boolean;
}

/** Snapshot of what a Guided session currently holds in model context. */
export interface GuideContextStats {
  recapCount: number;
  activeTokens: number;
  windowTarget: number;
  hasLedger?: boolean;
  ledgerChapterCount?: number;
  focusCount?: number;
}

/** One retrieval anchor (key term, character, concept, or motif) in a Chapter recap. */
export interface GuideDigestAnchor {
  term: string;
  note: string;
}

/** Reader-facing structured Chapter recap archived per finished chapter run. */
export interface GuideChapterDigest {
  thesis: string;
  points: string[];
  anchors: GuideDigestAnchor[];
  /** Optional verbatim citations like `[exact quote](cite:3)`. */
  quotes: string[];
  /** Single-sentence milestone used by the whole-book progression timeline. */
  milestone: string;
  /** Raw text fallback when parsing degraded output or legacy `guideRecap`. */
  rawFallback?: string;
  /** True when projected from a legacy on-spine `guideRecap` entry. */
  legacy?: boolean;
}

/** One chapter milestone row inside the rolling Book memory ledger. */
export interface GuideLedgerMilestone {
  chapterIndex: number;
  chapterTitle?: string;
  throughChapterIndex?: number;
  throughChapterTitle?: string;
  runAnchorId?: string | null;
  summary: string;
}

/** One evolving concept, character, or mechanism tracked across chapters. */
export interface GuideLedgerEntity {
  name: string;
  note: string;
  chapters?: string;
}

/** One unresolved question, foreshadowing, or narrative/argument tension. */
export interface GuideLedgerThread {
  text: string;
  chapter?: string;
}

/** Compact, bounded-size rolling Book memory ledger shared by model and UI. */
export interface GuideBookLedger {
  arcSummary: string;
  milestones: GuideLedgerMilestone[];
  entities: GuideLedgerEntity[];
  openThreads: GuideLedgerThread[];
  /** AI-distilled reader focus points from chapter side-thread Q&As. */
  inferredFocus: string[];
}

/** One user-authored Reader Focus note (root-anchored, never overwritten by AI). */
export interface GuideReaderFocusItem {
  id: string;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

/** Off-spine `guideMemory` tag on a Pi Session entry. */
export type GuideMemoryRef =
  | {
      kind: "chapter_bundle";
      anchorId: string;
      runAnchorId: string | null;
      chapterIndex: number;
      chapterTitle?: string;
      throughChapterIndex?: number;
      throughChapterTitle?: string;
      skipped?: boolean;
    }
  | {
      kind: "reader_focus";
      anchorId: null;
    };

/** One resolved Chapter recap record projected for UI and search. */
export interface GuideChapterDigestRecord {
  entryId: string;
  timestamp: string;
  anchorId: string | null;
  runAnchorId: string | null;
  chapterIndex: number;
  chapterTitle?: string;
  throughChapterIndex?: number;
  throughChapterTitle?: string;
  digest: GuideChapterDigest;
  modelId?: string;
}

/** Resolved rolling Book memory ledger record on the active spine. */
export interface GuideBookLedgerRecord {
  entryId: string;
  timestamp: string;
  anchorId: string;
  chapterIndex: number;
  chapterTitle?: string;
  throughChapterIndex?: number;
  throughChapterTitle?: string;
  ledger: GuideBookLedger;
}

/** Full off-spine Guide memory projection delivered to UI components. */
export interface GuideMemorySnapshot {
  /** Latest digest keyed by `runAnchorId` (or `"ch:<from>:<to>"` for legacy recaps). */
  digests: Record<string, GuideChapterDigestRecord>;
  /** Latest rolling Book memory ledger on the active spine, or null. */
  ledger: GuideBookLedgerRecord | null;
  /** User-pinned Reader Focus items (root-anchored). */
  pinnedFocus: GuideReaderFocusItem[];
  /** Normalized AI-inferred focus texts explicitly dismissed by the user. */
  dismissedInferred: string[];
  /** Chapters currently generating memory in the background. */
  generatingChapters: number[];
  /** Chapters whose most recent background memory generation failed. */
  failedChapters: Record<number, string>;
  /** True while a manual whole-book ledger rebuild is running. */
  ledgerGenerating?: boolean;
  /** Error message when the most recent manual ledger rebuild failed. */
  ledgerError?: string;
}

export interface BranchOption {
  /** The first user-message entry id of this sibling branch. */
  anchorId: string;
  /** Preview text of that first user message (truncated). */
  preview: string;
}

export interface AnchorBranchInfo {
  /** Sibling branches, ordered by first-user-message timestamp ascending. */
  options: BranchOption[];
  /** Index of the branch the current leafId is on; -1 when undetermined. */
  activeIndex: number;
}

/** Anchor tagging a Guided session side-thread entry to its chapter run (or null pre-guide). */
export interface SideThreadRef {
  anchorId: string | null;
}

/** Visible transcript + internal branch navigation for one chapter side-thread. */
export interface SideThreadSnapshot {
  messages: AgentMessage[];
  anchors: string[];
  navigation: Record<string, AnchorBranchInfo>;
}

/** Tag attaching an off-spine step revision entry to its target spine step anchor. */
export interface StepRevisionRef {
  targetAnchorId: string;
  revisionId: string;
  pace?: GuideStepPace;
  styleOverride?: string;
  modelId?: string;
  provider?: string;
}

/** One persisted (or live-streaming) off-spine revision of a Guided step. */
export interface StepRevisionEntry {
  revisionId: string;
  timestamp: string;
  pace?: GuideStepPace;
  styleOverride?: string;
  modelId?: string;
  provider?: string;
  content: string;
  blocks?: AssistantBlock[];
  stopReason?: "aborted" | "error" | "length";
  errorMessage?: string;
}

/** All off-spine revisions anchored to one spine Guided step entry. */
export interface StepRevisionSnapshot {
  targetAnchorId: string;
  revisions: StepRevisionEntry[];
  /** Selected revision id, or `"__original__"` when explicitly viewing the original spine explanation. */
  activeRevisionId: string;
}

/** Intent options passed when re-explaining a Guided step in place. */
export interface StepRevisionOptions {
  pace?: GuideStepPace;
  styleOverride?: string;
  modelOverride?: string;
}

/** Identifies an in-flight off-spine step revision prompt. */
export interface ActiveStepRevisionTarget {
  targetAnchorId: string;
  revisionId: string;
  pace?: GuideStepPace;
  styleOverride?: string;
  modelId?: string;
}

export interface AgentToolCall {
  toolCallId: string;
  tool: string;
  params: unknown;
  result?: unknown;
  done: boolean;
  isError?: boolean;
  /** The guided step a `guide_step` call took. */
  guide?: RecordedGuideStep;
}

export type AssistantBlock =
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | { type: "toolCall"; toolCall: AgentToolCall };

export interface UserMessage {
  role: "user";
  content: string;
  selection?: string;
  chapterHref?: string;
  /** A guided step sent as the user message, in Sessions recorded before the assistant took steps itself. */
  guide?: RecordedGuideStep;
  /** Continue or a picked step; the content is then its label. */
  guideRequest?: GuideRequest;
}

export interface AssistantChatMessage {
  role: "assistant";
  content: string;
  blocks?: AssistantBlock[];
  /** Terminal state of the persisted assistant message (UI only cares about non-normal endings). */
  stopReason?: "aborted" | "error" | "length";
  /** Preset, credential-free failure reason when `stopReason` is "error". */
  errorMessage?: string;
}

/**
 * Inline transcript marker for a context compaction. Rendered where the
 * compaction entry sits on the durable branch, carrying the summary the model
 * now sees in place of the compacted messages.
 */
export interface CompactionNotice {
  role: "notice";
  summary: string;
  tokensBefore: number;
}

/**
 * Inline transcript marker for a chapter recap in a Guided session, where the
 * recap entry sits on the branch: what the model keeps of a finished chapter.
 */
export interface GuideRecapMarker {
  role: "recap";
  chapterIndex: number;
  chapterTitle?: string;
  /** The last chapter of a recap that covers several, finished by one step. */
  throughChapterIndex?: number;
  throughChapterTitle?: string;
  text: string;
}

/**
 * Inline transcript marker for a manual context reset in a Guided session:
 * earlier turns were collapsed out of model context while keeping chapter recaps.
 */
export interface GuideContextCutMarker {
  role: "guide_cut";
  reason: "manual";
}

/**
 * One visible item in the transcript, index-aligned with `branchAnchors`.
 * `notice`, `recap` and `guide_cut` items are transcript markers, not chat turns.
 */
export type AgentMessage = UserMessage | AssistantChatMessage | CompactionNotice | GuideRecapMarker | GuideContextCutMarker;

/** Transcript markers are not chat turns. */
export function isTranscriptMarker(message: AgentMessage): message is CompactionNotice | GuideRecapMarker | GuideContextCutMarker {
  return message.role === "notice" || message.role === "recap" || message.role === "guide_cut";
}

/** The guided steps taken in a transcript, oldest first: by `guide_step` calls, or sent as user messages in older Sessions. */
export function takenGuideSteps(messages: readonly AgentMessage[]): RecordedGuideStep[] {
  return messages.flatMap((message) => {
    if (message.role === "user") return message.guide ? [message.guide] : [];
    if (message.role !== "assistant") return [];
    return (message.blocks ?? []).flatMap((block) => (block.type === "toolCall" && block.toolCall.guide ? [block.toolCall.guide] : []));
  });
}

type EventEnvelope = {
  version: number;
};

type RequestCorrelation = { requestId?: string };
type BookCorrelation = { bookId: string };
type SessionCorrelation = BookCorrelation & { sessionId: string };
type PromptCorrelation = SessionCorrelation & {
  promptId: string;
  sideThreadKey?: string;
  stepRevisionTarget?: ActiveStepRevisionTarget;
};
type SideThreadsPayload = {
  sideThreads?: Record<string, SideThreadSnapshot>;
  stepRevisions?: Record<string, StepRevisionSnapshot>;
  guideMemory?: GuideMemorySnapshot;
};

export type AgentEvent = EventEnvelope & (
  | ({ type: "book_loading" } & BookCorrelation & RequestCorrelation)
  | ({ type: "book_ready" } & BookCorrelation & RequestCorrelation)
  | ({ type: "book_closed"; bookId?: string } & RequestCorrelation)
  | ({ type: "prompt_started" } & PromptCorrelation & RequestCorrelation)
  | ({ type: "text_delta"; delta: string } & PromptCorrelation)
  | ({ type: "thinking_start"; contentIndex: number } & PromptCorrelation)
  | ({ type: "thinking_delta"; delta: string; contentIndex: number } & PromptCorrelation)
  | ({ type: "thinking_end"; contentIndex: number } & PromptCorrelation)
  | ({ type: "tool_start"; toolCallId: string; tool: string; params: unknown } & PromptCorrelation)
  /** `guide`: the step a `guide_step` call took. */
  | ({ type: "tool_end"; toolCallId: string; result: unknown; isError: boolean; guide?: GuideStep } & PromptCorrelation)
  // Context maintenance runs inside a prompt or in the background after one,
  // so compaction events correlate to the Session, not to a prompt.
  // `reason: "overflow"`: a request exceeded the context window and is retried after compaction.
  | ({ type: "compaction_started"; reason: "budget" | "overflow"; sideThreadKey?: string } & SessionCorrelation)
  | ({ type: "compaction_completed"; messages: AgentMessage[]; anchors: string[]; navigation: Record<string, AnchorBranchInfo>; sideThreadKey?: string } & SideThreadsPayload & SessionCorrelation)
  | ({ type: "compaction_failed"; aborted: boolean; sideThreadKey?: string } & SessionCorrelation)
  // A chapter recap was written after a guided turn, in the same background
  // task as context maintenance.
  | ({ type: "guide_recap_added"; messages: AgentMessage[]; anchors: string[]; navigation: Record<string, AnchorBranchInfo> } & SideThreadsPayload & SessionCorrelation)
  // Off-spine Guide memory (chapter digest, rolling ledger, reader focus, or background status) changed.
  | ({ type: "guide_memory_updated"; guideMemory: GuideMemorySnapshot } & SessionCorrelation)
  // A Guided session's sliding window advanced or was manually reset.
  | ({ type: "guide_window_updated"; messages: AgentMessage[]; anchors: string[]; navigation: Record<string, AnchorBranchInfo> } & SideThreadsPayload & SessionCorrelation)
  | ({ type: "session_archived" } & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "session_unarchived" } & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "retry_scheduled"; attempt: number; maxAttempts: number; delayMs: number } & PromptCorrelation)
  | ({ type: "prompt_end"; messages?: AgentMessage[]; anchors?: string[]; navigation?: Record<string, AnchorBranchInfo> } & SideThreadsPayload & PromptCorrelation)
  | ({ type: "prompt_aborted"; messages?: AgentMessage[]; anchors?: string[]; navigation?: Record<string, AnchorBranchInfo> } & SideThreadsPayload & PromptCorrelation & RequestCorrelation)
  | ({ type: "session_created"; kind?: SessionKind } & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "session_switched"; messages: AgentMessage[]; anchors?: string[]; navigation?: Record<string, AnchorBranchInfo> } & SideThreadsPayload & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "branch_switched"; messages: AgentMessage[]; anchors: string[]; navigation: Record<string, AnchorBranchInfo>; sideThreadKey?: string } & SideThreadsPayload & SessionCorrelation & RequestCorrelation)
  | ({ type: "step_revision_selected"; targetAnchorId: string; revisionId: string } & SideThreadsPayload & SessionCorrelation & RequestCorrelation)
  | ({ type: "session_rewound"; messages: AgentMessage[] } & PromptCorrelation & RequestCorrelation)
  | ({ type: "session_deleted" } & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "session_renamed"; title: string } & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "session_config_updated"; systemPrompt?: string } & BookCorrelation & { sessionId: string } & RequestCorrelation)
  | ({ type: "sessions_list"; sessions: AgentSessionSummary[] } & BookCorrelation & RequestCorrelation)
  | ({ type: "error"; sideThreadKey?: string; stepRevisionTarget?: ActiveStepRevisionTarget } & AgentError)
);
