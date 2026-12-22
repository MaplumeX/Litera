import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentConfigDialog } from "@/components/AgentConfigDialog";
import { ChatOutlineRail, userMessagePreview, type ChatOutlineItem } from "@/components/chat/ChatOutlineRail";
import { CitationContext } from "@/components/chat/Citation";
import { BookImageContext } from "@/components/chat/BookImage";
import { CompactionStatus } from "@/components/chat/CompactionNotice";
import { EmptyState } from "@/components/chat/EmptyState";
import { guideStepLabel } from "@/components/chat/GuideBar";
import { GuideRangePicker } from "@/components/chat/GuideRangePicker";
import { GuideStepMarkerPlaceholder } from "@/components/chat/GuideStepMarker";
import { HoldHeight } from "@/components/chat/HoldHeight";
import { ModelSwitcher } from "@/components/chat/ModelSwitcher";
import { SessionConfigDialog, type SessionConfigTarget } from "@/components/chat/SessionConfigDialog";
import { TypingIndicator } from "@/components/chat/TypingIndicator";
import { GuideChapterBar, GuideChapterFooter } from "./GuideChapterBar";
import { GuideChapterGroup, GuideTimelineDivider } from "./GuideChapterGroup";
import { GuideControlDock } from "./GuideControlDock";
import { GuideIncompleteStepCard } from "./GuideIncompleteStepCard";
import { GuideMemoryPanel } from "./GuideMemoryPanel";
import { GuideSideThread } from "./GuideSideThread";
import type { GuideStepAction } from "./GuideStepSection";
import type { QuoteLocation } from "@/agent/book/book-content";
import { listBuiltinModelIds } from "@/agent/runtime/model-resolution";
import { canonicalGuidedSession, sideThreadAnchorFromKey } from "@/agent/sessions/pi-session";
import type { GuideBlockTarget } from "@/lib/guide-marks";
import {
  findRunIdForChapter,
  findRunIdForMessage,
  findRunIdForStep,
  findSideQuestionUserIndex,
  projectGuideDocument,
  resolveActiveGuideRun,
  type GuideChapterRun,
  type GuideDocument,
  type GuideIncompleteStepNode,
  type GuideSearchHit,
  type GuideSideQaNode,
  type GuideStepNode,
  type GuideTimelineMarker,
} from "@/lib/guide-document";
import { useGuideBridge } from "@/lib/use-guide-bridge";
import { lockColResizeCursor } from "@/lib/resize-cursor";
import { useAssistantModelControls } from "@/lib/use-assistant-model-controls";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tip } from "@/components/ui/tooltip";
import { MobileDrawer } from "@/mobile/MobileDrawer";
import { useCitationActions } from "@/lib/use-citation-actions";
import { useTranscriptScroll } from "@/lib/use-transcript-scroll";
import {
  clampSessionRailWidth,
  loadSessionRailWidth,
  saveSessionRailWidth,
} from "@/lib/session-rail-width";
import { chatActivity, type ChatActivity } from "@/lib/chat-activity";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  isTranscriptMarker,
  type GuideRequest,
  type GuideSelection,
  type GuideStep,
  type GuideStepPace,
  type RecordedGuideStep,
  type StepRevisionOptions,
} from "@/types/agent";
import { CHATGPT_PROVIDER_ID, isCustomProviderId } from "@/types/agent-config";

interface BackgroundGenerationState {
  baselineStepCount: number;
  requestedLabel: string | null;
  requestedChapterIndex: number | null;
  phase: "generating" | "ready" | "incomplete";
  targetStepIndex: number | null;
  targetMessageIndex: number | null;
  targetRunId: string | null;
  targetLabel: string | null;
}

function stepStartChapterIndex(step: RecordedGuideStep | null | undefined): number | null {
  if (!step) return null;
  return "from" in step ? step.from.chapterIndex : step.chapterIndex;
}

export interface GuideWorkspaceHandle {
  fillInput: (text: string, chapterHref?: string) => void;
  guideTo: (selection: GuideSelection) => void;
  guideChapter: (href: string) => void;
  scrollToMessage: (messageIndex: number) => void;
  scrollToStep: (stepIndex: number) => void;
  scrollToChapter: (chapterIndex: number) => void;
  scrollToQuestion: (userMessageIndex: number) => void;
  openSettings: () => void;
}

export interface GuideNavRailRenderContext {
  document: GuideDocument;
  activeChapterIndex: number | null;
  archivedSessions: ReturnType<typeof useGuideBridge>["state"]["sessions"];
  viewingArchivedId: string | null;
  isStreaming: boolean;
  onScrollToChapter: (chapterIndex: number) => void;
  onScrollToStep: (stepIndex: number) => void;
  onScrollToQuestion: (userMessageIndex: number) => void;
  onGuideChapter: (href: string) => void;
  onOpenSettings: () => void;
  onViewArchived: (sessionId: string) => void;
  onReturnToCanonical: () => void;
  onRenameArchived: (sessionId: string, title: string) => void;
  onDeleteArchived: (sessionId: string) => void;
  onRestoreArchived: (sessionId: string) => void;
}

export interface GuideWorkspaceProps {
  bookId: string;
  currentChapterHref?: string;
  onOpenQuote?: (location: QuoteLocation, quote: string, block?: GuideBlockTarget) => void;
  variant?: "docked" | "workspace";
  /** Phone shell: touch-sized controls, single-row dock, and mobile bottom sheets. */
  mobile?: boolean;
  /** Desktop workspace: show the left navigation rail; drawer mode: open the navigation drawer. */
  navRailOpen?: boolean;
  /** How `renderNavRail` is presented: inline side rail (desktop) or modal drawer (mobile). */
  navRailMode?: "inline" | "drawer";
  /** Controlled open-state callback when `navRailMode === "drawer"`. */
  onNavRailOpenChange?: (open: boolean) => void;
  /** Optional custom left rail renderer (e.g. `GuideNavRail`). */
  renderNavRail?: (ctx: GuideNavRailRenderContext) => ReactNode;
  /** Optional bridge injected when wrapped by another host. */
  bridge?: ReturnType<typeof useGuideBridge>;
  /** Auto-activate or create the canonical Guided session when mounted standalone. */
  autoActivateCanonical?: boolean;
  onActivityChange?: (activity: ChatActivity) => void;
  /** Declarative per-step extension actions (e.g. Save as note). */
  extraStepActions?: (step: GuideStepNode) => readonly GuideStepAction[];
  /** Optional controls beside the progression bar (e.g. explanation pace selector). */
  progressionExtras?: ReactNode;
  /** Optional hook to enrich outgoing `guideRequest` options (e.g. pace override). */
  transformGuideRequest?: (request: GuideRequest) => GuideRequest;
}

/**
 * First-class companion-book workspace for Guided reading: renders chapters,
 * step sections, inline figures, and anchored collapsible side-threads instead
 * of a flat chat transcript.
 */
export const GuideWorkspace = forwardRef<GuideWorkspaceHandle, GuideWorkspaceProps>(
  function GuideWorkspace(
    {
      bookId,
      currentChapterHref,
      onOpenQuote,
      variant = "workspace",
      mobile = false,
      navRailOpen = true,
      navRailMode,
      onNavRailOpenChange,
      renderNavRail,
      bridge: injectedBridge,
      autoActivateCanonical = true,
      onActivityChange,
      extraStepActions,
      progressionExtras,
      transformGuideRequest,
    },
    ref,
  ) {
    const { t } = useT();
    const internalBridge = useGuideBridge(injectedBridge ? "" : bookId);
    const bridge = injectedBridge ?? internalBridge;
    const {
      state,
      abort,
      newGuidedSession,
      restartGuide,
      restoreGuide,
      renameSession,
      deleteSession,
      contextStats: guideContextStats,
      resetContext: resetGuideContext,
      updateReaderFocus,
      regenerateChapterMemory,
      refreshBookLedger,
      finishedChapters: guideFinishedChapters,
      nextStep: nextGuideStep,
      stepAfterChapter: guideStepAfterChapter,
      stepAtHref: guideStepAtHref,
      outline: guideOutline,
      outlineChapter: guideOutlineChapter,
      stepTo: guideStepTo,
      stepToSelection: guideStepToSelection,
      stepAnchor: guideStepAnchor,
      stepImages: guideStepImages,
      readStepImageUrl,
      takeStep,
      askSideQuestion,
      editTurn: editPrompt,
      editSideTurn,
      regenerateTurn,
      regenerateSideTurn,
      reviseStep,
      selectStepRevision,
      undoLatestStep,
      dismissIncompleteTail,
      rollbackToChapterRun,
      switchSession,
      updateConfig: updateSessionConfig,
      switchBranchAtAnchor,
      switchSideBranchAtAnchor,
      locateQuote,
    } = bridge;
    const [pace, setPace] = useState<GuideStepPace>("standard");

    const citationActions = useCitationActions(bookId, locateQuote, onOpenQuote);
    const [input, setInput] = useState("");
    const [pendingSelection, setPendingSelection] = useState<{
      text: string;
      chapterHref?: string;
    } | null>(null);
    const [showConfig, setShowConfig] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [invokeError, setInvokeError] = useState<string | null>(null);
    const [configSession, setConfigSession] = useState<SessionConfigTarget | null>(null);
    const [editingQa, setEditingQa] = useState<GuideSideQaNode | null>(null);
    const [editDraft, setEditDraft] = useState("");
    const [expandedQuestionIndex, setExpandedQuestionIndex] = useState<number | null>(null);
    const [focusedRunId, setFocusedRunId] = useState<string | null>(null);
    const [bgGen, setBgGen] = useState<BackgroundGenerationState | null>(null);
    const [bgTargetVisible, setBgTargetVisible] = useState(false);
    const [viewingArchivedId, setViewingArchivedId] = useState<string | null>(null);
    const [computedStep, setComputedStep] = useState<GuideStep | null | undefined>(undefined);
    const [pickedStep, setPickedStep] = useState<GuideStep | null | undefined>(undefined);
    const [finishedChapterSet, setFinishedChapterSet] = useState<ReadonlySet<number>>(() => new Set());
    const [rangePickerOpen, setRangePickerOpen] = useState(false);
    const [memoryPanelOpen, setMemoryPanelOpen] = useState(false);
    const [railWidth, setRailWidth] = useState(loadSessionRailWidth);
    const railResizeRef = useRef<{
      startX: number;
      startWidth: number;
      maxWidth: number;
      releaseCursor: () => void;
    } | null>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const pendingJumpRef = useRef<
      | { kind: "top" }
      | { kind: "bottom"; smooth: boolean }
      | { kind: "item"; messageIndex: number }
      | null
    >(null);
    const pendingExternalActionRef = useRef<
      | { kind: "guideTo"; selection: GuideSelection }
      | { kind: "guideChapter"; href: string }
      | null
    >(null);
    const autoInitRef = useRef<string | null>(null);

    const {
      configSnapshot,
      thinkingLevel,
      customModels,
      handleModelSelect,
      handleThinkingLevelChange,
    } = useAssistantModelControls(setInvokeError);

    const [providerModels, setProviderModels] = useState<string[]>([]);
    const activeProvider = configSnapshot?.provider ?? null;
    const activeModel = configSnapshot?.model ?? null;
    const customModelsKey = customModels.join("\0");
    useEffect(() => {
      const updateIfChanged = (next: string[]) => {
        setProviderModels((prev) =>
          prev.length === next.length && prev.every((id, idx) => id === next[idx]) ? prev : next,
        );
      };
      if (!activeProvider) {
        updateIfChanged([]);
        return;
      }
      if (
        isCustomProviderId(activeProvider) ||
        (activeProvider === CHATGPT_PROVIDER_ID && customModels.length > 0)
      ) {
        updateIfChanged(customModels);
        return;
      }
      let cancelled = false;
      void listBuiltinModelIds(activeProvider).then((ids) => {
        if (!cancelled) updateIfChanged(ids);
      });
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeProvider, customModelsKey]);

    const availableModels = useMemo(
      () =>
        activeModel && !providerModels.includes(activeModel)
          ? [activeModel, ...providerModels]
          : providerModels,
      [activeModel, providerModels],
    );

    const isWorkspace = variant === "workspace";
    const isStreaming = submitting || state.status === "prompting";
    const bookReady = state.status === "bookReady" || state.status === "prompting";
    const error = invokeError ?? state.error?.message ?? null;

    const canonical = useMemo(() => canonicalGuidedSession(state.sessions), [state.sessions]);
    const archivedGuidedSessions = useMemo(
      () =>
        state.sessions.filter(
          (session) => session.kind === "guided" && session.id !== canonical?.id,
        ),
      [canonical?.id, state.sessions],
    );
    const activeSession = useMemo(
      () => state.sessions.find((session) => session.id === state.sessionId),
      [state.sessionId, state.sessions],
    );
    const isGuided = activeSession?.kind === "guided";
    const isViewingArchived =
      Boolean(viewingArchivedId && state.sessionId === viewingArchivedId) ||
      Boolean(isGuided && canonical && activeSession?.id !== canonical.id);

    // Ensure the Book's canonical Guided session is active when mounted standalone in Guide mode.
    useEffect(() => {
      if (!autoActivateCanonical || state.status !== "bookReady" || isStreaming) return;
      if (viewingArchivedId) {
        if (state.sessionId !== viewingArchivedId) {
          void switchSession(viewingArchivedId).catch((err) => setInvokeError(String(err)));
        }
        return;
      }
      if (canonical) {
        if (state.sessionId === canonical.id) return;
        if (autoInitRef.current === canonical.id) return;
        autoInitRef.current = canonical.id;
        void switchSession(canonical.id).catch((err) => {
          autoInitRef.current = null;
          setInvokeError(String(err));
        });
      } else if (!isGuided) {
        // Wait for initial sessions list before creating a new canonical Guided session.
        if (state.sessionListRequestId !== null) return;
        if (autoInitRef.current === "__create__") return;
        autoInitRef.current = "__create__";
        void newGuidedSession().catch((err) => {
          autoInitRef.current = null;
          setInvokeError(String(err));
        });
      }
    }, [
      autoActivateCanonical,
      canonical,
      isGuided,
      isStreaming,
      newGuidedSession,
      state.sessionId,
      state.sessionListRequestId,
      state.status,
      switchSession,
      viewingArchivedId,
    ]);

    const document = useMemo<GuideDocument>(
      () =>
        projectGuideDocument({
          bookId,
          sessionId: state.sessionId,
          messages: isGuided ? state.messages : [],
          branchAnchors: state.branchAnchors,
          branchNavigation: state.branchNavigation,
          sideThreads: isGuided ? state.sideThreads : undefined,
          activeSideThreadKey: state.activeSideThreadKey,
          stepRevisions: isGuided ? state.stepRevisions : undefined,
          activeRevisionTarget: state.activeRevisionTarget,
          guideMemory: isGuided ? state.guideMemory : null,
          isStreaming,
        }),
      [
        bookId,
        isGuided,
        isStreaming,
        state.activeRevisionTarget,
        state.activeSideThreadKey,
        state.branchAnchors,
        state.branchNavigation,
        state.guideMemory,
        state.messages,
        state.sessionId,
        state.sideThreads,
        state.stepRevisions,
      ],
    );

    const guideStarted = document.hasStarted;
    const nextStep = pickedStep !== undefined ? pickedStep : computedStep;

    let lastChatIndex = -1;
    for (let i = state.messages.length - 1; i >= 0; i -= 1) {
      if (!isTranscriptMarker(state.messages[i])) {
        lastChatIndex = i;
        break;
      }
    }
    const lastChatMessage = lastChatIndex >= 0 ? state.messages[lastChatIndex] : undefined;

    const activeMessagesForActivity = useMemo(() => {
      if (state.activeRevisionTarget) {
        const snap = state.stepRevisions[state.activeRevisionTarget.targetAnchorId];
        const rev = snap?.revisions.find(
          (item) => item.revisionId === state.activeRevisionTarget?.revisionId,
        );
        return rev
          ? [
              {
                role: "assistant" as const,
                content: rev.content,
                blocks: rev.blocks,
                stopReason: rev.stopReason,
                errorMessage: rev.errorMessage,
              },
            ]
          : [];
      }
      return state.activeSideThreadKey
        ? (state.sideThreads[state.activeSideThreadKey]?.messages ?? state.messages)
        : state.messages;
    }, [state.activeRevisionTarget, state.activeSideThreadKey, state.messages, state.sideThreads, state.stepRevisions]);
    const activity = chatActivity(activeMessagesForActivity, isStreaming);
    useEffect(() => {
      onActivityChange?.({
        answering: activity.answering,
        preview: activity.preview,
        failed: activity.failed,
      });
    }, [onActivityChange, activity.answering, activity.preview, activity.failed]);

    const { activeRun, activeRunIndex, latestRun, isViewingHistory } = useMemo(
      () => resolveActiveGuideRun(document, focusedRunId),
      [document, focusedRunId],
    );
    const isFirstRun = activeRunIndex === 0;
    const isLatestRun = !isViewingHistory;
    const prevRun = activeRunIndex > 0 ? document.runs[activeRunIndex - 1] : null;
    const nextRun =
      activeRunIndex >= 0 && activeRunIndex + 1 < document.runs.length
        ? document.runs[activeRunIndex + 1]
        : null;

    const outlineItems = useMemo<ChatOutlineItem[]>(() => {
      const items: ChatOutlineItem[] = [];
      if (!activeRun || isFirstRun) {
        for (const qa of document.orphanSideThreads) {
          items.push({
            messageIndex: qa.userMessageIndex,
            preview: userMessagePreview(qa.question),
            kind: "question",
          });
        }
      }
      if (activeRun) {
        for (const step of activeRun.steps) {
          items.push({
            messageIndex: step.messageIndex,
            preview:
              step.partNumber !== undefined
                ? t("guide.outlinePart", { part: step.partNumber })
                : step.label,
            kind: "step",
          });
        }
        for (const qa of activeRun.sideThreads) {
          items.push({
            messageIndex: qa.userMessageIndex,
            preview: userMessagePreview(qa.question),
            kind: "question",
          });
        }
      }
      return items;
    }, [activeRun, document.orphanSideThreads, isFirstRun, t]);

    const trackedIndices = useMemo(
      () => outlineItems.map((item) => item.messageIndex),
      [outlineItems],
    );

    const scrollContentKey = useMemo(
      () => ({
        messages: state.messages,
        sideThreads: state.sideThreads,
        stepRevisions: state.stepRevisions,
      }),
      [state.messages, state.sideThreads, state.stepRevisions],
    );

    const scroll = useTranscriptScroll({
      bookId,
      sessionId: state.sessionId,
      isStreaming,
      // Guided steps and in-place revisions are long-form reading text: never pull
      // the viewport down on streaming deltas. Keep chat-style follow for side Q&A.
      autoFollowStreaming: Boolean(state.activeSideThreadKey),
      contentKey: scrollContentKey,
      trackedIndices,
    });

    const activeChapterIndex = activeRun?.chapterIndex ?? null;

    const markersByAfterStep = useMemo(() => {
      const map = new Map<number, GuideTimelineMarker[]>();
      for (const marker of document.markers) {
        if (marker.afterStepIndex === null) continue;
        const list = map.get(marker.afterStepIndex) ?? [];
        list.push(marker);
        map.set(marker.afterStepIndex, list);
      }
      return map;
    }, [document.markers]);

    const leadingMarkers = useMemo(
      () => document.markers.filter((marker) => marker.afterStepIndex === null),
      [document.markers],
    );

    const incompleteStepsByAfterStep = useMemo(() => {
      const map = new Map<number, GuideIncompleteStepNode[]>();
      for (const attempt of document.incompleteSteps) {
        if (attempt.afterStepIndex === null) continue;
        const list = map.get(attempt.afterStepIndex) ?? [];
        list.push(attempt);
        map.set(attempt.afterStepIndex, list);
      }
      return map;
    }, [document.incompleteSteps]);

    const leadingIncompleteSteps = useMemo(
      () => document.incompleteSteps.filter((attempt) => attempt.afterStepIndex === null),
      [document.incompleteSteps],
    );

    const activeTailIncompleteId = useMemo(() => {
      const last = document.incompleteSteps[document.incompleteSteps.length - 1];
      if (!last) return null;
      return (last.afterStepIndex ?? -1) === document.steps.length - 1 ? last.id : null;
    }, [document.incompleteSteps, document.steps.length]);

    useEffect(() => {
      setInvokeError(null);
      setSubmitting(false);
      setEditingQa(null);
      setEditDraft("");
      setExpandedQuestionIndex(null);
      setFocusedRunId(null);
      setBgGen(null);
      setBgTargetVisible(false);
      setViewingArchivedId(null);
      pendingJumpRef.current = null;
      autoInitRef.current = null;
    }, [bookId]);

    useEffect(() => {
      setEditingQa(null);
      setEditDraft("");
      setPickedStep(undefined);
      setFocusedRunId(null);
      setBgGen(null);
      setBgTargetVisible(false);
      pendingJumpRef.current = null;
    }, [state.sessionId]);

    const executeJump = useCallback(
      (
        jump:
          | { kind: "top" }
          | { kind: "bottom"; smooth: boolean }
          | { kind: "item"; messageIndex: number },
      ) => {
        if (jump.kind === "top") {
          const container = scroll.scrollContainerRef.current;
          if (container) container.scrollTop = 0;
        } else if (jump.kind === "bottom") {
          scroll.scrollToBottom(jump.smooth);
        } else {
          requestAnimationFrame(() => scroll.scrollToItem(jump.messageIndex));
        }
      },
      [scroll],
    );

    const focusRun = useCallback(
      (
        runId: string | null,
        jump:
          | { kind: "top" }
          | { kind: "bottom"; smooth: boolean }
          | { kind: "item"; messageIndex: number },
      ) => {
        const targetRunId = runId ?? latestRun?.id ?? null;
        const normalizedFocus =
          targetRunId && latestRun && targetRunId === latestRun.id ? null : targetRunId;
        if (!targetRunId || targetRunId === activeRun?.id) {
          setFocusedRunId(normalizedFocus);
          executeJump(jump);
          return;
        }
        pendingJumpRef.current = jump;
        setFocusedRunId(normalizedFocus);
      },
      [activeRun?.id, executeJump, latestRun],
    );

    useEffect(() => {
      const jump = pendingJumpRef.current;
      if (!jump) return;
      pendingJumpRef.current = null;
      executeJump(jump);
    }, [activeRun?.id, executeJump]);

    useEffect(() => {
      if (state.promptId || state.error) setSubmitting(false);
    }, [state.promptId, state.error]);

    useEffect(() => {
      if (!isGuided || !bookReady || isViewingArchived) {
        setComputedStep(undefined);
        setFinishedChapterSet(new Set());
        return;
      }
      if (isStreaming) return;
      let cancelled = false;
      nextGuideStep(currentChapterHref)
        .then((step) => {
          if (!cancelled) setComputedStep(step);
        })
        .catch((err) => {
          if (!cancelled) setInvokeError(String(err));
        });
      if (typeof guideFinishedChapters === "function") {
        guideFinishedChapters()
          .then((chapters) => {
            if (!cancelled) setFinishedChapterSet(new Set(chapters));
          })
          .catch(() => {});
      }
      return () => {
        cancelled = true;
      };
    }, [
      bookReady,
      currentChapterHref,
      guideFinishedChapters,
      isGuided,
      isStreaming,
      isViewingArchived,
      nextGuideStep,
      state.messages,
      state.sessionId,
    ]);

    const openGuideStep = useCallback(
      async (step: RecordedGuideStep) => {
        if (!onOpenQuote) return false;
        const anchor = await guideStepAnchor(step);
        if (!anchor?.href) return false;
        onOpenQuote(
          { status: "verified", chapterIndex: anchor.chapterIndex, href: anchor.href },
          anchor.snippet,
          anchor.target,
        );
        return true;
      },
      [guideStepAnchor, onOpenQuote],
    );

    useEffect(() => {
      setBgGen((prev) => {
        if (!prev || prev.phase !== "generating") return prev;
        const hasNewStep = document.steps.length > prev.baselineStepCount;
        const newStep = hasNewStep ? document.steps[prev.baselineStepCount] : null;
        const nextTargetStepIndex = newStep ? newStep.stepIndex : prev.targetStepIndex;
        const nextTargetMessageIndex = newStep ? newStep.messageIndex : prev.targetMessageIndex;
        const nextTargetRunId = newStep
          ? findRunIdForStep(document, newStep.stepIndex)
          : prev.targetRunId;
        const nextTargetLabel = newStep ? newStep.label : prev.targetLabel;

        if (!isStreaming) {
          if (hasNewStep && newStep) {
            return {
              ...prev,
              phase: "ready",
              targetStepIndex: nextTargetStepIndex,
              targetMessageIndex: nextTargetMessageIndex,
              targetRunId: nextTargetRunId,
              targetLabel: nextTargetLabel,
            };
          }
          if (activeTailIncompleteId && isViewingHistory) {
            return {
              ...prev,
              phase: "incomplete",
              targetRunId: latestRun?.id ?? null,
            };
          }
          return null;
        }

        if (
          nextTargetStepIndex === prev.targetStepIndex &&
          nextTargetMessageIndex === prev.targetMessageIndex &&
          nextTargetRunId === prev.targetRunId &&
          nextTargetLabel === prev.targetLabel
        ) {
          return prev;
        }
        return {
          ...prev,
          targetStepIndex: nextTargetStepIndex,
          targetMessageIndex: nextTargetMessageIndex,
          targetRunId: nextTargetRunId,
          targetLabel: nextTargetLabel,
        };
      });
    }, [activeTailIncompleteId, document, isStreaming, isViewingHistory, latestRun?.id]);

    useEffect(() => {
      if (!bgGen) {
        setBgTargetVisible(false);
        return;
      }
      const checkVisibility = () => {
        let visible = false;
        if (bgGen.phase === "incomplete") {
          visible = !isViewingHistory && scroll.isNearBottom();
        } else if (bgGen.targetRunId !== null) {
          visible =
            bgGen.targetRunId === activeRun?.id &&
            bgGen.targetMessageIndex !== null &&
            scroll.isItemVisible(bgGen.targetMessageIndex);
        } else {
          const crossChapterExpected =
            bgGen.requestedChapterIndex !== null &&
            activeRun !== null &&
            bgGen.requestedChapterIndex !== activeRun.chapterIndex;
          visible = !isViewingHistory && !crossChapterExpected && scroll.isNearBottom();
        }
        if (bgGen.phase === "ready" && visible) {
          setBgGen(null);
          setBgTargetVisible(false);
          return;
        }
        setBgTargetVisible(visible);
      };

      checkVisibility();
      const container = scroll.scrollContainerRef.current;
      if (!container) return;
      container.addEventListener("scroll", checkVisibility, { passive: true });
      return () => {
        container.removeEventListener("scroll", checkVisibility);
      };
    }, [activeRun, bgGen, document.steps.length, isViewingHistory, scroll]);

    const sendGuideRequest = useCallback(
      async (label: string, rawRequest: GuideRequest) => {
        if (isStreaming || !bookId || isViewingArchived) return;
        const guideRequest = transformGuideRequest ? transformGuideRequest(rawRequest) : rawRequest;
        const plannedStep = guideRequest.step ?? nextStep ?? null;
        const requestedLabel = plannedStep ? guideStepLabel(plannedStep) : null;
        const requestedChapterIndex = stepStartChapterIndex(plannedStep);
        const pinnedRunId = activeRun?.id ?? null;
        setPickedStep(undefined);
        setEditingQa(null);
        setEditDraft("");
        setInvokeError(null);
        setSubmitting(true);
        if (pinnedRunId) {
          // Pin the reader's current chapter run and scroll position so starting a
          // new step (including one in a new chapter) never yanks the viewport away.
          setFocusedRunId(pinnedRunId);
          setBgGen({
            baselineStepCount: document.steps.length,
            requestedLabel,
            requestedChapterIndex,
            phase: "generating",
            targetStepIndex: null,
            targetMessageIndex: null,
            targetRunId: null,
            targetLabel: null,
          });
        } else {
          setBgGen(null);
        }
        try {
          await takeStep(label, guideRequest, { pace });
        } catch (err) {
          setInvokeError(String(err));
          setSubmitting(false);
          setBgGen(null);
        }
      },
      [
        activeRun?.id,
        bookId,
        document.steps.length,
        isStreaming,
        isViewingArchived,
        nextStep,
        pace,
        takeStep,
        transformGuideRequest,
      ],
    );

    const sendGuideStep = useCallback(
      (step: GuideStep) => sendGuideRequest(guideStepLabel(step), { step }),
      [sendGuideRequest],
    );

    const handleGuideContinue = useCallback(() => {
      if (!nextStep) return;
      if (pickedStep || !guideStarted) void sendGuideStep(nextStep);
      else void sendGuideRequest(t("chat.guide.continueMessage"), {});
    }, [guideStarted, nextStep, pickedStep, sendGuideRequest, sendGuideStep, t]);

    const handleGuideSkip = useCallback(async () => {
      if (!nextStep || isStreaming) return;
      setInvokeError(null);
      try {
        setPickedStep(await guideStepAfterChapter(nextStep));
      } catch (err) {
        setInvokeError(String(err));
      }
    }, [guideStepAfterChapter, isStreaming, nextStep]);

    const loadGuideOutline = useCallback(
      () =>
        nextStep ? guideOutline(nextStep) : Promise.resolve({ chapters: [], more: null }),
      [guideOutline, nextStep],
    );

    const loadGuideOutlineChapter = useCallback(
      (chapterIndex: number) =>
        nextStep && guideOutlineChapter
          ? guideOutlineChapter(nextStep, chapterIndex)
          : Promise.resolve(null),
      [guideOutlineChapter, nextStep],
    );

    const handleGuideRangePick = useCallback(
      async (to: { chapterIndex: number; block: number }) => {
        if (!nextStep || isStreaming) return;
        setRangePickerOpen(false);
        setInvokeError(null);
        try {
          const step = await guideStepTo(nextStep, to);
          if (step) await sendGuideStep(step);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [guideStepTo, isStreaming, nextStep, sendGuideStep],
    );

    const handleSendQuestion = useCallback(async () => {
      const text = input.trim();
      if (!text || isStreaming || !bookId || isViewingArchived) return;
      setEditingQa(null);
      setEditDraft("");
      const selection = pendingSelection?.text;
      const chapterHref = pendingSelection?.chapterHref ?? currentChapterHref;
      const sideThreadAnchorId = activeRun?.anchorEntryId ?? null;
      setInput("");
      setPendingSelection(null);
      setInvokeError(null);
      setSubmitting(true);
      // Stay inside the viewed chapter run; follow-up Q&As branch per chapter.
      scroll.scrollToBottom(true);
      try {
        await askSideQuestion(text, { selection, chapterHref, sideThreadAnchorId });
      } catch (err) {
        setInput((current) => (current ? current : text));
        if (selection) {
          setPendingSelection((current) => current ?? { text: selection, chapterHref });
        }
        setInvokeError(String(err));
        setSubmitting(false);
      }
    }, [
      activeRun?.anchorEntryId,
      askSideQuestion,
      bookId,
      currentChapterHref,
      input,
      isStreaming,
      isViewingArchived,
      pendingSelection,
      scroll,
    ]);

    const handleAbort = useCallback(async () => {
      setInvokeError(null);
      try {
        await abort();
      } catch (err) {
        setInvokeError(String(err));
      }
    }, [abort]);

    const handleStartEditQa = useCallback(
      (qa: GuideSideQaNode) => {
        if (isStreaming || isViewingArchived) return;
        setEditingQa(qa);
        setEditDraft(qa.question);
      },
      [isStreaming, isViewingArchived],
    );

    const handleCancelEdit = useCallback(() => {
      setEditingQa(null);
      setEditDraft("");
    }, []);

    const handleSaveEdit = useCallback(async () => {
      if (!editingQa || isViewingArchived) return;
      const text = editDraft.trim();
      if (!text || isStreaming || !bookId) return;
      const qa = editingQa;
      const { selection, chapterHref } = qa;
      setEditingQa(null);
      setInvokeError(null);
      setSubmitting(true);
      try {
        if (qa.sideThreadKey !== undefined && qa.sideMessageIndex !== undefined) {
          scroll.scrollToBottom(true);
          await editSideTurn(
            sideThreadAnchorFromKey(qa.sideThreadKey),
            qa.sideMessageIndex,
            text,
            { selection, chapterHref },
            { role: "user", content: text, selection, chapterHref },
          );
        } else {
          focusRun(null, { kind: "bottom", smooth: true });
          await editPrompt(
            qa.userMessageIndex,
            text,
            { selection, chapterHref },
            { role: "user", content: text, selection, chapterHref },
          );
        }
        setEditDraft("");
      } catch (err) {
        setInvokeError(String(err));
        setSubmitting(false);
        setEditingQa(qa);
      }
    }, [
      bookId,
      editDraft,
      editPrompt,
      editSideTurn,
      editingQa,
      focusRun,
      isStreaming,
      isViewingArchived,
      scroll,
    ]);

    const handleRegenerate = useCallback(
      async (atIndex?: number) => {
        if (isViewingArchived) return;
        const start =
          atIndex === undefined
            ? state.messages.length - 1
            : Math.min(atIndex, state.messages.length - 1);
        let targetIndex = -1;
        for (let i = start; i >= 0; i--) {
          if (state.messages[i].role === "user") {
            targetIndex = i;
            break;
          }
        }
        if (targetIndex < 0 || isStreaming || !bookId) return;
        const original = state.messages[targetIndex];
        if (!original || original.role !== "user") return;
        const rawReq =
          original.guideRequest ?? (original.guide ? { step: original.guide } : undefined);
        const withPace: GuideRequest | undefined = rawReq
          ? {
              ...rawReq,
              ...(pace !== "standard" ? { pace } : {}),
            }
          : undefined;
        if (withPace && pace === "standard") delete withPace.pace;
        const guideRequest =
          withPace && transformGuideRequest ? transformGuideRequest(withPace) : withPace;
        setEditingQa(null);
        setEditDraft("");
        setInvokeError(null);
        setSubmitting(true);
        if (activeRun?.id) {
          setFocusedRunId(activeRun.id);
          if (guideRequest) {
            const stepsBeforeTarget = document.steps.filter(
              (step) => (step.requestMessageIndex ?? step.messageIndex) < targetIndex,
            ).length;
            const plannedStep = guideRequest.step ?? nextStep ?? null;
            setBgGen({
              baselineStepCount: stepsBeforeTarget,
              requestedLabel: plannedStep ? guideStepLabel(plannedStep) : null,
              requestedChapterIndex: stepStartChapterIndex(plannedStep),
              phase: "generating",
              targetStepIndex: null,
              targetMessageIndex: null,
              targetRunId: null,
              targetLabel: null,
            });
          } else {
            setBgGen(null);
          }
        } else {
          setBgGen(null);
        }
        try {
          const legacyGuide = Boolean(original.guide && !original.guideRequest);
          const requestChanged =
            Boolean(rawReq) &&
            JSON.stringify(guideRequest) !== JSON.stringify(rawReq);
          if (legacyGuide || requestChanged) {
            await editPrompt(
              targetIndex,
              original.content,
              { selection: original.selection, chapterHref: original.chapterHref, guideRequest },
              {
                role: "user",
                content: original.content,
                selection: original.selection,
                chapterHref: original.chapterHref,
                ...(guideRequest ? { guideRequest } : {}),
              },
            );
          } else {
            await regenerateTurn(targetIndex);
          }
        } catch (err) {
          setInvokeError(String(err));
          setSubmitting(false);
          setBgGen(null);
        }
      },
      [
        activeRun?.id,
        bookId,
        document.steps,
        editPrompt,
        isStreaming,
        isViewingArchived,
        nextStep,
        pace,
        regenerateTurn,
        state.messages,
        transformGuideRequest,
      ],
    );

    const handleRegenerateQa = useCallback(
      async (qa: GuideSideQaNode) => {
        if (isViewingArchived || isStreaming || !bookId) return;
        if (qa.sideThreadKey !== undefined && qa.sideMessageIndex !== undefined) {
          setEditingQa(null);
          setEditDraft("");
          setInvokeError(null);
          setSubmitting(true);
          scroll.scrollToBottom(true);
          try {
            await regenerateSideTurn(
              sideThreadAnchorFromKey(qa.sideThreadKey),
              qa.sideMessageIndex,
            );
          } catch (err) {
            setInvokeError(String(err));
            setSubmitting(false);
          }
          return;
        }
        await handleRegenerate(qa.assistantMessageIndex ?? qa.userMessageIndex);
      },
      [bookId, handleRegenerate, isStreaming, isViewingArchived, regenerateSideTurn, scroll],
    );

    const handleSwitchBranch = useCallback(
      async (anchorId: string, direction: -1 | 1) => {
        if (isStreaming || isViewingArchived) return;
        if (editingQa) {
          setEditingQa(null);
          setEditDraft("");
        }
        setInvokeError(null);
        try {
          await switchBranchAtAnchor(anchorId, direction);
          scroll.scrollToBottom(false);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [editingQa, isStreaming, isViewingArchived, scroll, switchBranchAtAnchor],
    );

    const handleSwitchQaBranch = useCallback(
      async (qa: GuideSideQaNode, anchorId: string, direction: -1 | 1) => {
        if (isStreaming || isViewingArchived) return;
        if (editingQa) {
          setEditingQa(null);
          setEditDraft("");
        }
        setInvokeError(null);
        try {
          if (qa.sideThreadKey !== undefined) {
            await switchSideBranchAtAnchor(qa.sideThreadKey, anchorId, direction);
          } else {
            await switchBranchAtAnchor(anchorId, direction);
            scroll.scrollToBottom(false);
          }
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [editingQa, isStreaming, isViewingArchived, scroll, switchBranchAtAnchor, switchSideBranchAtAnchor],
    );

    const handleReviseStep = useCallback(
      async (targetAnchorId: string, options: StepRevisionOptions) => {
        if (isStreaming || isViewingArchived || !bookId) return;
        setEditingQa(null);
        setEditDraft("");
        setInvokeError(null);
        setSubmitting(true);
        // Stay anchored on the viewed chapter run during off-spine in-place revision.
        try {
          await reviseStep(targetAnchorId, options);
        } catch (err) {
          setInvokeError(String(err));
          setSubmitting(false);
        }
      },
      [bookId, isStreaming, isViewingArchived, reviseStep],
    );

    const handleSelectRevision = useCallback(
      async (targetAnchorId: string, revisionId: string) => {
        if (isStreaming || isViewingArchived) return;
        setInvokeError(null);
        try {
          await selectStepRevision(targetAnchorId, revisionId);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [isStreaming, isViewingArchived, selectStepRevision],
    );

    const handleUndoLatestStep = useCallback(async () => {
      if (isStreaming || isViewingArchived) return;
      setInvokeError(null);
      setPickedStep(undefined);
      try {
        await undoLatestStep();
      } catch (err) {
        setInvokeError(String(err));
      }
    }, [isStreaming, isViewingArchived, undoLatestStep]);

    const handleDismissIncompleteTail = useCallback(async () => {
      if (isStreaming || isViewingArchived) return;
      setInvokeError(null);
      try {
        await dismissIncompleteTail();
      } catch (err) {
        setInvokeError(String(err));
      }
    }, [dismissIncompleteTail, isStreaming, isViewingArchived]);

    const handleRetryIncompleteWithModel = useCallback(
      async (model: string, messageIndex: number) => {
        if (isStreaming || isViewingArchived) return;
        await handleModelSelect(model);
        await handleRegenerate(messageIndex);
      },
      [handleModelSelect, handleRegenerate, isStreaming, isViewingArchived],
    );

    const handleRollbackChapter = useCallback(
      async (run: GuideChapterRun) => {
        if (isStreaming || isViewingArchived || !run.anchorEntryId) return;
        setInvokeError(null);
        setPickedStep(undefined);
        try {
          await rollbackToChapterRun(run.anchorEntryId);
          setFocusedRunId(null);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [isStreaming, isViewingArchived, rollbackToChapterRun],
    );

    const handleSaveSessionConfig = useCallback(
      async (systemPrompt: string) => {
        const session = configSession;
        if (!session) return;
        setInvokeError(null);
        try {
          await updateSessionConfig(session.id, systemPrompt);
          setConfigSession(null);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [configSession, updateSessionConfig],
    );

    const fillInput = useCallback((text: string, chapterHref?: string) => {
      setPendingSelection({ text, chapterHref });
      setInput("");
      inputRef.current?.focus();
    }, []);

    const guideTo = useCallback(
      async (selection: GuideSelection) => {
        if (isViewingArchived) return;
        if (!isGuided || !nextStep) {
          pendingExternalActionRef.current = { kind: "guideTo", selection };
          return;
        }
        if (isStreaming) {
          setInvokeError(t("chat.guide.selectionBusy"));
          return;
        }
        setInvokeError(null);
        try {
          const result = await guideStepToSelection(nextStep, selection);
          if ("step" in result) await sendGuideStep(result.step);
          else
            setInvokeError(
              t(
                result.error === "before"
                  ? "chat.guide.selectionBefore"
                  : "chat.guide.selectionNotFound",
              ),
            );
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [guideStepToSelection, isGuided, isStreaming, isViewingArchived, nextStep, sendGuideStep, t],
    );

    const guideChapter = useCallback(
      async (href: string) => {
        if (isViewingArchived) return;
        if (!isGuided || !bookReady) {
          pendingExternalActionRef.current = { kind: "guideChapter", href };
          return;
        }
        if (isStreaming) {
          setInvokeError(t("chat.guide.selectionBusy"));
          return;
        }
        setInvokeError(null);
        try {
          const step = await guideStepAtHref(href);
          if (step) await sendGuideStep(step);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [bookReady, guideStepAtHref, isGuided, isStreaming, isViewingArchived, sendGuideStep, t],
    );

    useEffect(() => {
      pendingExternalActionRef.current = null;
    }, [bookId]);

    useEffect(() => {
      const pending = pendingExternalActionRef.current;
      if (!pending || isViewingArchived || isStreaming) return;
      if (pending.kind === "guideTo") {
        if (!isGuided || !nextStep) return;
        pendingExternalActionRef.current = null;
        void guideTo(pending.selection);
      } else if (pending.kind === "guideChapter") {
        if (!isGuided || !bookReady) return;
        pendingExternalActionRef.current = null;
        void guideChapter(pending.href);
      }
    }, [bookReady, guideChapter, guideTo, isGuided, isStreaming, isViewingArchived, nextStep]);

    const handleRereadChapter = useCallback(
      async (run: GuideChapterRun) => {
        if (!isGuided || !bookReady || isViewingArchived || isStreaming) return;
        const firstStep = run.steps[0];
        if (!firstStep) return;
        setInvokeError(null);
        try {
          const anchor = await guideStepAnchor(firstStep.step);
          const href =
            anchor?.href ??
            document.chapters.find((chapter) => chapter.chapterIndex === run.chapterIndex)?.href;
          if (href) await guideChapter(href);
        } catch (err) {
          setInvokeError(String(err));
        }
      },
      [bookReady, document.chapters, guideChapter, guideStepAnchor, isGuided, isStreaming, isViewingArchived],
    );

    const handleSelectRun = useCallback(
      (runId: string) => {
        if (bgGen && bgGen.phase !== "generating" && bgGen.targetRunId === runId) {
          setBgGen(null);
        }
        focusRun(runId, { kind: "top" });
      },
      [bgGen, focusRun],
    );

    const handleJumpBgGen = useCallback(() => {
      const current = bgGen;
      setBgGen(null);
      if (!current) return;
      if (current.targetRunId && current.targetMessageIndex !== null) {
        focusRun(current.targetRunId, { kind: "item", messageIndex: current.targetMessageIndex });
        return;
      }
      focusRun(null, { kind: "bottom", smooth: true });
    }, [bgGen, focusRun]);

    const handleJumpLatest = useCallback(() => {
      const current = bgGen;
      setBgGen(null);
      if (
        current &&
        current.targetRunId &&
        latestRun &&
        current.targetRunId === latestRun.id &&
        current.targetMessageIndex !== null
      ) {
        focusRun(null, { kind: "item", messageIndex: current.targetMessageIndex });
        return;
      }
      focusRun(null, { kind: "bottom", smooth: false });
    }, [bgGen, focusRun, latestRun]);

    const handleJumpToHit = useCallback(
      (hit: GuideSearchHit) => {
        if (hit.kind === "question") setExpandedQuestionIndex(hit.messageIndex);
        focusRun(hit.runId, { kind: "item", messageIndex: hit.messageIndex });
      },
      [focusRun],
    );

    const scrollToStep = useCallback(
      (stepIndex: number) => {
        const step = document.steps[stepIndex];
        if (!step) return;
        const runId = findRunIdForStep(document, stepIndex);
        focusRun(runId, { kind: "item", messageIndex: step.messageIndex });
      },
      [document, focusRun],
    );

    const scrollToChapter = useCallback(
      (chapterIndex: number) => {
        const runId = findRunIdForChapter(document, chapterIndex);
        if (runId) focusRun(runId, { kind: "top" });
      },
      [document, focusRun],
    );

    const scrollToQuestion = useCallback(
      (userMessageIndex: number) => {
        setExpandedQuestionIndex(userMessageIndex);
        const runId = findRunIdForMessage(document, userMessageIndex);
        focusRun(runId, { kind: "item", messageIndex: userMessageIndex });
      },
      [document, focusRun],
    );

    const scrollToMessage = useCallback(
      (messageIndex: number) => {
        const questionUserIndex = findSideQuestionUserIndex(document, messageIndex);
        if (questionUserIndex !== null) setExpandedQuestionIndex(questionUserIndex);
        const runId = findRunIdForMessage(document, messageIndex);
        focusRun(runId, { kind: "item", messageIndex });
      },
      [document, focusRun],
    );

    const openSettings = useCallback(() => {
      const target = activeSession ?? canonical;
      if (target) setConfigSession(target);
    }, [activeSession, canonical]);

    useImperativeHandle(
      ref,
      () => ({
        fillInput,
        guideTo: (selection) => void guideTo(selection),
        guideChapter: (href) => void guideChapter(href),
        scrollToMessage,
        scrollToStep,
        scrollToChapter,
        scrollToQuestion,
        openSettings,
      }),
      [
        fillInput,
        guideChapter,
        guideTo,
        openSettings,
        scrollToChapter,
        scrollToMessage,
        scrollToQuestion,
        scrollToStep,
      ],
    );

    useEffect(() => () => {
      railResizeRef.current?.releaseCursor();
    }, []);

    const startRailResize = useCallback(
      (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        const panel = e.currentTarget.parentElement;
        const panelWidth = panel?.getBoundingClientRect().width ?? window.innerWidth;
        railResizeRef.current?.releaseCursor();
        railResizeRef.current = {
          startX: e.clientX,
          startWidth: railWidth,
          maxWidth: panelWidth / 2,
          releaseCursor: lockColResizeCursor(),
        };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      [railWidth],
    );

    const onRailResizeMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = railResizeRef.current;
      if (!drag) return;
      setRailWidth(
        clampSessionRailWidth(drag.startWidth + (e.clientX - drag.startX), drag.maxWidth),
      );
    }, []);

    const endRailResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = railResizeRef.current;
      if (!drag) return;
      railResizeRef.current = null;
      drag.releaseCursor();
      const next = clampSessionRailWidth(
        drag.startWidth + (e.clientX - drag.startX),
        drag.maxWidth,
      );
      setRailWidth(next);
      saveSessionRailWidth(next);
    }, []);

    const cancelRailResize = useCallback(() => {
      railResizeRef.current?.releaseCursor();
      railResizeRef.current = null;
    }, []);

    const effectiveNavRailMode = navRailMode ?? (isWorkspace ? "inline" : "drawer");
    const hasInlineNavRail = effectiveNavRailMode === "inline" && Boolean(renderNavRail);
    const hasDrawerNavRail = effectiveNavRailMode === "drawer" && Boolean(renderNavRail);
    const showChapterBar = Boolean(
      activeRun &&
        (mobile
          ? document.runs.length >= 2 || isViewingHistory
          : document.runs.length >= 2 || !(hasInlineNavRail && navRailOpen)),
    );
    const showOutlineRail = isWorkspace && outlineItems.length >= 2;

    const closeDrawerIfNeeded = useCallback(() => {
      if (hasDrawerNavRail) onNavRailOpenChange?.(false);
    }, [hasDrawerNavRail, onNavRailOpenChange]);

    const navRailContent =
      hasInlineNavRail || (hasDrawerNavRail && navRailOpen)
        ? renderNavRail!({
            document,
            activeChapterIndex,
            archivedSessions: archivedGuidedSessions,
            viewingArchivedId,
            isStreaming,
            onScrollToChapter: (chapterIndex) => {
              scrollToChapter(chapterIndex);
              closeDrawerIfNeeded();
            },
            onScrollToStep: (stepIndex) => {
              scrollToStep(stepIndex);
              closeDrawerIfNeeded();
            },
            onScrollToQuestion: (userMessageIndex) => {
              scrollToQuestion(userMessageIndex);
              closeDrawerIfNeeded();
            },
            onGuideChapter: (href) => {
              closeDrawerIfNeeded();
              void guideChapter(href);
            },
            onOpenSettings: () => {
              closeDrawerIfNeeded();
              openSettings();
            },
            onViewArchived: (id) => {
              setViewingArchivedId(id);
              closeDrawerIfNeeded();
              void switchSession(id).catch((err) => setInvokeError(String(err)));
            },
            onReturnToCanonical: () => {
              setViewingArchivedId(null);
              closeDrawerIfNeeded();
              if (canonical) {
                void switchSession(canonical.id).catch((err) => setInvokeError(String(err)));
              }
            },
            onRenameArchived: (id, title) => {
              setInvokeError(null);
              void renameSession?.(id, title).catch((err) => setInvokeError(String(err)));
            },
            onDeleteArchived: (id) => {
              setInvokeError(null);
              void deleteSession?.(id)
                .then(() => {
                  if (viewingArchivedId === id) {
                    setViewingArchivedId(null);
                    if (canonical && canonical.id !== id) {
                      return switchSession(canonical.id);
                    }
                  }
                })
                .catch((err) => setInvokeError(String(err)));
            },
            onRestoreArchived: (id) => {
              setInvokeError(null);
              setViewingArchivedId(null);
              setFocusedRunId(null);
              autoInitRef.current = id;
              closeDrawerIfNeeded();
              void restoreGuide?.(id).catch((err) => {
                autoInitRef.current = null;
                setInvokeError(String(err));
              });
            },
          })
        : null;

    const showEmptyState =
      !document.hasStarted &&
      document.orphanSideThreads.length === 0 &&
      document.pendingSteps.length === 0 &&
      document.incompleteSteps.length === 0 &&
      !error;
    const showLeadingIncomplete = (!activeRun || isFirstRun) && leadingIncompleteSteps.length > 0;
    const showPendingSteps = (!activeRun || isLatestRun) && document.pendingSteps.length > 0;
    const showSpineTyping =
      (!activeRun || isLatestRun) &&
      !state.activeSideThreadKey &&
      !state.activeRevisionTarget &&
      isStreaming &&
      (!lastChatMessage || lastChatMessage.role === "user");
    const hasRunBody = showLeadingIncomplete || Boolean(activeRun) || showPendingSteps || showSpineTyping;
    const bgGenLabel = bgGen?.targetLabel ?? bgGen?.requestedLabel ?? null;
    const showBgGenPill = Boolean(bgGen && !bgTargetVisible);

    return (
      <CitationContext.Provider value={citationActions}>
        <BookImageContext.Provider value={bookReady ? readStepImageUrl : undefined}>
          <div
            data-testid="guide-workspace"
          className={cn("relative flex h-full min-h-0", !isWorkspace && "bg-card")}
        >
          {hasInlineNavRail && (
            <div
              hidden={!navRailOpen}
              className={
                navRailOpen
                  ? "h-full min-h-0 shrink-0 overflow-hidden"
                  : "h-full w-0 overflow-hidden"
              }
              style={navRailOpen ? { width: railWidth } : undefined}
            >
              {navRailContent}
            </div>
          )}
          {hasInlineNavRail && navRailOpen && (
            <div
              className="absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none select-none bg-transparent hover:bg-primary/30"
              style={{ left: railWidth - 3 }}
              role="separator"
              aria-orientation="vertical"
              aria-label={t("guide.navTitle")}
              onPointerDown={startRailResize}
              onPointerMove={onRailResizeMove}
              onPointerUp={endRailResize}
              onPointerCancel={cancelRailResize}
            />
          )}
          {hasDrawerNavRail && (
            <MobileDrawer
              open={navRailOpen}
              onOpenChange={(open) => onNavRailOpenChange?.(open)}
              title={t("guide.navTitle")}
              header={<div className="sr-only">{t("guide.navTitle")}</div>}
            >
              {navRailContent}
            </MobileDrawer>
          )}

          <div
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col font-chat",
              isWorkspace
                ? cn(
                    "my-2 mr-1 overflow-hidden rounded-xl bg-background shadow-soft",
                    hasInlineNavRail && navRailOpen ? "ml-1" : "ml-2",
                  )
                : "h-full",
            )}
          >
            {!bookReady && (
              <p className="px-4 py-1.5 text-xs text-muted-foreground" role="status">
                {t("chat.waitingBook")}
              </p>
            )}

            {isViewingArchived && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
              >
                <span>{t("guide.archivedBanner")}</span>
                {canonical && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setViewingArchivedId(null);
                      void switchSession(canonical.id).catch((err) => setInvokeError(String(err)));
                    }}
                  >
                    <ArrowLeft className="h-3 w-3" />
                    {t("guide.navArchivedBack")}
                  </Button>
                )}
              </div>
            )}

            {showChapterBar && activeRun && (
              <GuideChapterBar
                document={document}
                activeRun={activeRun}
                activeRunIndex={activeRunIndex}
                isViewingHistory={isViewingHistory}
                compact={!isWorkspace}
                mobile={mobile}
                onSelectRun={handleSelectRun}
                onJumpLatest={handleJumpLatest}
                onJumpToHit={handleJumpToHit}
              />
            )}

            <div className="relative min-h-0 flex-1">
              <div
                ref={scroll.scrollContainerRef}
                onScroll={scroll.handleScroll}
                onScrollEnd={scroll.finishJump}
                data-testid="guide-document-scroll"
                className={cn(
                  "chat-message-scroll h-full space-y-6 overflow-y-auto",
                  showOutlineRail ? "py-4 pr-4 pl-12" : "px-4 py-4",
                )}
              >
                {configSnapshot && !configSnapshot.configured && (
                  <div className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="flex-1">
                      {t("chat.unconfigured")}
                      <Button
                        size="sm"
                        variant="outline"
                        className="ml-2 h-6 text-xs"
                        onClick={() => setShowConfig(true)}
                      >
                        {t("chat.openSettings")}
                      </Button>
                    </div>
                  </div>
                )}

                {showEmptyState && (
                  <EmptyState
                    hasSelection={pendingSelection != null}
                    bookReady={bookReady}
                    guided
                    onSuggestion={(text) => {
                      setInput(text);
                      inputRef.current?.focus();
                    }}
                  />
                )}

                {(!activeRun || isFirstRun) &&
                  leadingMarkers.map((marker) => (
                    <GuideTimelineDivider key={`lead-${marker.messageIndex}`} marker={marker} />
                  ))}

                {(!activeRun || isFirstRun) && document.orphanSideThreads.length > 0 && (
                  <GuideSideThread
                    threads={document.orphanSideThreads}
                    defaultExpanded
                    expandedQuestionIndex={expandedQuestionIndex}
                    isStreaming={isStreaming}
                    bookReady={bookReady}
                    readOnly={isViewingArchived}
                    mobile={mobile}
                    editingQaId={editingQa?.id ?? null}
                    editDraft={editDraft}
                    onDraftChange={setEditDraft}
                    onStartEdit={handleStartEditQa}
                    onSaveEdit={() => void handleSaveEdit()}
                    onCancelEdit={handleCancelEdit}
                    onRegenerate={(qa) => void handleRegenerateQa(qa)}
                    onSwitchBranch={(qa, anchorId, dir) => void handleSwitchQaBranch(qa, anchorId, dir)}
                    registerItem={scroll.registerItem}
                  />
                )}

                {hasRunBody && (
                  <HoldHeight
                    key={activeRun?.id ?? "__initial__"}
                    active={
                      isStreaming &&
                      (!activeRun || isLatestRun) &&
                      !state.activeSideThreadKey &&
                      !state.activeRevisionTarget
                    }
                    className="space-y-6"
                  >
                    {showLeadingIncomplete &&
                      leadingIncompleteSteps.map((attempt) => (
                        <GuideIncompleteStepCard
                          key={attempt.id}
                          node={attempt}
                          defaultExpanded={attempt.id === activeTailIncompleteId}
                          isTail={attempt.id === activeTailIncompleteId}
                          bookReady={bookReady}
                          isStreaming={isStreaming}
                          readOnly={isViewingArchived}
                          mobile={mobile}
                          availableModels={availableModels}
                          currentModel={activeModel}
                          onRegenerate={(idx) => void handleRegenerate(idx)}
                          onRetryWithModel={(model, idx) => void handleRetryIncompleteWithModel(model, idx)}
                          onDismiss={() => void handleDismissIncompleteTail()}
                          registerItem={scroll.registerItem}
                        />
                      ))}

                    {activeRun && (
                      <GuideChapterGroup
                        key={activeRun.id}
                        run={activeRun}
                        isLatestRun={isLatestRun}
                        chapterCompleted={finishedChapterSet.has(activeRun.chapterIndex)}
                        subsequentRunsCount={Math.max(0, document.runs.length - 1 - activeRunIndex)}
                        markersByAfterStep={markersByAfterStep}
                        incompleteStepsByAfterStep={incompleteStepsByAfterStep}
                        activeTailIncompleteId={activeTailIncompleteId}
                        expandedQuestionIndex={expandedQuestionIndex}
                        bookReady={bookReady}
                        isStreaming={isStreaming}
                        readOnly={isViewingArchived}
                        mobile={mobile}
                        canOpenStep={Boolean(onOpenQuote)}
                        availableModels={availableModels}
                        currentModel={activeModel}
                        onOpenStep={openGuideStep}
                        loadStepImages={guideStepImages}
                        loadStepImageUrl={readStepImageUrl}
                        onRegenerateMessage={(idx) => void handleRegenerate(idx)}
                        onRetryIncompleteWithModel={(model, idx) =>
                          void handleRetryIncompleteWithModel(model, idx)
                        }
                        onDismissIncompleteTail={() => void handleDismissIncompleteTail()}
                        onReviseStep={(anchorId, opts) => void handleReviseStep(anchorId, opts)}
                        onSelectRevision={(anchorId, revId) => void handleSelectRevision(anchorId, revId)}
                        onUndoLatestStep={() => void handleUndoLatestStep()}
                        onRereadChapter={(run) => void handleRereadChapter(run)}
                        onRollbackChapter={(run) => void handleRollbackChapter(run)}
                        onRegenerateChapterMemory={
                          regenerateChapterMemory
                            ? (chapterIndex, runAnchorId, throughChapterIndex) => {
                                setInvokeError(null);
                                void regenerateChapterMemory(
                                  chapterIndex,
                                  runAnchorId,
                                  throughChapterIndex,
                                ).catch((err) => setInvokeError(String(err)));
                              }
                            : undefined
                        }
                        onSwitchBranch={(anchorId, dir) => void handleSwitchBranch(anchorId, dir)}
                        editingQaId={editingQa?.id ?? null}
                        editDraft={editDraft}
                        onDraftChange={setEditDraft}
                        onStartEditQa={handleStartEditQa}
                        onSaveEdit={() => void handleSaveEdit()}
                        onCancelEdit={handleCancelEdit}
                        onRegenerateQa={(qa) => void handleRegenerateQa(qa)}
                        onSwitchQaBranch={(qa, anchorId, dir) => void handleSwitchQaBranch(qa, anchorId, dir)}
                        registerItem={scroll.registerItem}
                        extraActions={extraStepActions}
                      />
                    )}

                    {showPendingSteps &&
                      document.pendingSteps.map((pending) => (
                        <GuideStepMarkerPlaceholder key={pending.id} />
                      ))}

                    {showSpineTyping && (
                      <div className="flex gap-2">
                        <TypingIndicator />
                      </div>
                    )}
                  </HoldHeight>
                )}

                {error && (
                  <div className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 px-2 py-1 text-xs text-destructive">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {(!activeRun || isLatestRun) && state.compaction && (
                  <CompactionStatus status={state.compaction.status} />
                )}

                {activeRun && document.runs.length >= 2 && (
                  <GuideChapterFooter
                    prevRun={prevRun}
                    nextRun={nextRun}
                    mobile={mobile}
                    onSelectRun={handleSelectRun}
                  />
                )}

                <div ref={scroll.endRef} />
              </div>

              {showOutlineRail && (
                <ChatOutlineRail
                  key={`${bookId}:${state.sessionId ?? ""}`}
                  items={outlineItems}
                  activeMessageIndex={scroll.activeIndex}
                  onGoTo={scroll.scrollToItem}
                />
              )}

              {showBgGenPill && bgGen && (
                <div
                  data-testid="guide-bg-status-pill"
                  data-phase={bgGen.phase}
                  role="status"
                  aria-live="polite"
                  className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3"
                >
                  <div className="pointer-events-auto flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-popover/95 py-1 pr-1.5 pl-3 text-xs text-popover-foreground shadow-float backdrop-blur-md">
                    {bgGen.phase === "generating" ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden />
                    ) : bgGen.phase === "ready" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
                    )}
                    <span className="min-w-0 truncate">
                      {bgGen.phase === "generating"
                        ? bgGenLabel
                          ? t("guide.bgGeneratingNamed", { label: bgGenLabel })
                          : t("guide.bgGenerating")
                        : bgGen.phase === "ready"
                          ? bgGenLabel
                            ? t("guide.bgReadyNamed", { label: bgGenLabel })
                            : t("guide.bgReady")
                          : t("guide.bgIncomplete")}
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      data-testid="guide-bg-status-jump"
                      onClick={handleJumpBgGen}
                      className={cn(
                        "ml-0.5 shrink-0 rounded-full bg-primary/10 px-2.5 text-2xs font-medium text-primary hover:bg-primary/15",
                        mobile ? "h-7" : "h-6",
                      )}
                    >
                      {t("guide.bgJump")}
                    </Button>
                    <button
                      type="button"
                      data-testid="guide-bg-status-dismiss"
                      aria-label={t("common.close")}
                      onClick={() => setBgGen(null)}
                      className={cn(
                        "flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground",
                        mobile ? "h-7 w-7" : "h-5 w-5",
                      )}
                    >
                      <X className="h-3 w-3" aria-hidden />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <GuideControlDock
              nextStep={isGuided ? nextStep : undefined}
              started={guideStarted}
              bookReady={bookReady}
              isStreaming={isStreaming}
              readOnly={isViewingArchived}
              mobile={mobile}
              pace={pace}
              onPaceChange={setPace}
              onContinue={handleGuideContinue}
              onSkip={() => void handleGuideSkip()}
              onPick={() => setRangePickerOpen(true)}
              contextStats={guideContextStats ? guideContextStats() : null}
              onResetContext={
                resetGuideContext
                  ? () => {
                      setInvokeError(null);
                      void resetGuideContext().catch((err) => setInvokeError(String(err)));
                    }
                  : undefined
              }
              onOpenMemory={isGuided ? () => setMemoryPanelOpen(true) : undefined}
              input={input}
              onInputChange={setInput}
              onSend={() => void handleSendQuestion()}
              onAbort={() => void handleAbort()}
              pendingSelection={pendingSelection}
              onClearSelection={() => setPendingSelection(null)}
              textareaRef={inputRef}
              thinkingLevel={thinkingLevel}
              onThinkingLevelChange={(level) => void handleThinkingLevelChange(level)}
              progressionExtras={
                <>
                  <Select
                    value={pace}
                    onValueChange={(value) => setPace(value as GuideStepPace)}
                    disabled={isStreaming}
                  >
                    <Tip label={t("guide.paceLabel")}>
                      <SelectTrigger
                        aria-label={t("guide.paceLabel")}
                        className="mt-1 h-7 w-auto gap-1 rounded-full border-border/70 bg-transparent px-2 text-2xs text-muted-foreground shadow-none focus:ring-0"
                      >
                        <SelectValue />
                      </SelectTrigger>
                    </Tip>
                    <SelectContent position="popper" side="top" align="end">
                      <SelectItem value="standard">{t("guide.paceStandard")}</SelectItem>
                      <SelectItem value="compact">{t("guide.paceCompact")}</SelectItem>
                      <SelectItem value="deep">{t("guide.paceDeep")}</SelectItem>
                    </SelectContent>
                  </Select>
                  {progressionExtras}
                </>
              }
              leadingControls={
                <ModelSwitcher
                  provider={configSnapshot?.provider ?? null}
                  model={configSnapshot?.model ?? null}
                  configured={configSnapshot?.configured ?? false}
                  customModels={customModels}
                  isStreaming={isStreaming}
                  onModelSelect={(model) => void handleModelSelect(model)}
                  onOpenConfig={() => setShowConfig(true)}
                />
              }
            />

            {isGuided && bookReady && nextStep && !isViewingArchived && (
              <GuideRangePicker
                open={rangePickerOpen}
                onOpenChange={setRangePickerOpen}
                step={nextStep}
                loadOutline={loadGuideOutline}
                loadChapterBlocks={loadGuideOutlineChapter}
                onPick={(to) => void handleGuideRangePick(to)}
                mobile={mobile}
              />
            )}

            {isGuided && (
              <GuideMemoryPanel
                open={memoryPanelOpen}
                onOpenChange={setMemoryPanelOpen}
                memory={document.memory}
                contextStats={guideContextStats ? guideContextStats() : null}
                bookReady={bookReady}
                isStreaming={isStreaming}
                hasCompletedChapters={
                  finishedChapterSet.size > 0 ||
                  Boolean(document.memory?.ledger) ||
                  Object.keys(document.memory?.digests ?? {}).length > 0
                }
                readOnly={isViewingArchived}
                mobile={mobile}
                onJumpToChapter={(chapterIndex) => {
                  const runId = findRunIdForChapter(document, chapterIndex);
                  if (runId) handleSelectRun(runId);
                }}
                onRefreshLedger={
                  refreshBookLedger
                    ? () => {
                        setInvokeError(null);
                        void refreshBookLedger().catch((err) => setInvokeError(String(err)));
                      }
                    : undefined
                }
                onUpdateReaderFocus={
                  updateReaderFocus
                    ? (update) => {
                        setInvokeError(null);
                        void updateReaderFocus(update).catch((err) => setInvokeError(String(err)));
                      }
                    : undefined
                }
                onResetContext={
                  resetGuideContext
                    ? () => {
                        setInvokeError(null);
                        void resetGuideContext().catch((err) => setInvokeError(String(err)));
                      }
                    : undefined
                }
              />
            )}

            <AgentConfigDialog open={showConfig} onClose={() => setShowConfig(false)} />
            <SessionConfigDialog
              key={configSession?.id ?? "none"}
              open={configSession !== null}
              session={configSession}
              isStreaming={isStreaming}
              onClose={() => setConfigSession(null)}
              onSave={(p) => void handleSaveSessionConfig(p)}
              onRestartGuided={
                restartGuide
                  ? (id) => {
                      setConfigSession(null);
                      setViewingArchivedId(null);
                      setInvokeError(null);
                      void restartGuide(id).catch((err) => setInvokeError(String(err)));
                    }
                  : undefined
              }
            />
          </div>
          </div>
        </BookImageContext.Provider>
      </CitationContext.Provider>
    );
  },
);
