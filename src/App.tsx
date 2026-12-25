import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import {
  WindowControls,
  titlebarClassName,
  useMacFullscreen,
  useTitlebarWindowDrag,
} from "@/components/WindowControls";
import {
  BookText,
  ChevronLeft,
  List,
  Loader2,
  MessageSquare,
  NotebookPen,
  PanelLeft,
  Pause,
  Type,
  Volume2,
} from "lucide-react";
import { ReaderView, type SelectionCapture } from "@/components/ReaderView";
import { PageGuideCard } from "@/components/PageGuideCard";
import { ChatWorkspace, type ChatWorkspaceHandle } from "@/components/chat/ChatWorkspace";
import { GuideWorkspace, type GuideWorkspaceHandle } from "@/components/guide/GuideWorkspace";
import { GuideNavRail } from "@/components/guide/GuideNavRail";
import { embeddedAgentRuntime } from "@/agent/runtime/embedded-runtime";
import { guideController } from "@/agent/runtime/guide-controller";
import { useGuideDocument } from "@/lib/use-guide-document";
import { projectGuideDocument, type GuideDocument, type GuideStepNode } from "@/lib/guide-document";
import {
  buildGuideStepNote,
  defaultGuideExportFileName,
  formatGuideExportMarkdown,
} from "@/lib/guide-export";
import type { AgentSessionSummary, GuideSelection } from "@/types/agent";
import type { QuoteLocation } from "@/agent/book/book-content";
import type { GuideBlockTarget } from "@/lib/guide-marks";
import { LibraryView } from "@/components/LibraryView";
import {
  BookImportConfirmDialog,
  BookImportNotices,
} from "@/components/BookImportFeedback";
import { ReaderProgressBar } from "@/components/ReaderProgressBar";
import { ReaderTtsBar } from "@/components/ReaderTtsBar";
import { TocSidebar, TocSidebarActions } from "@/components/TocSidebar";
import { ReaderSidePanel, type ReaderSidePanelTab } from "@/components/ReaderSidePanel";
import { AnnotationsSidebar } from "@/components/AnnotationsSidebar";
import { BookSearchPanel } from "@/components/BookSearchPanel";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { lockColResizeCursor } from "@/lib/resize-cursor";
import type { BookmarkRecord, HighlightRecord } from "@/types/library";
import { invokeErrorMessage } from "@/lib/app-error";
import { useBookImport } from "@/lib/use-book-import";
import { useOpenPaths } from "@/lib/use-open-paths";
import { useIncomingBooks } from "@/lib/use-incoming-books";
import { usePlatformLifecycle } from "@/lib/use-platform-lifecycle";
import { useReaderSession } from "@/lib/use-reader-session";
import { useSyncScheduler } from "@/lib/use-sync-scheduler";
import { pushBeforeLeaving } from "@/lib/sync-runner";
import { useIdleChrome } from "@/lib/use-idle-chrome";
import { useT } from "@/lib/i18n";
import { shortBookTitle } from "@/lib/book-title";
import { cn } from "@/lib/utils";
import { clampTocWidth, loadTocWidth, saveTocWidth } from "@/lib/toc-sidebar-width";
import {
  clampAgentBookWidth,
  loadAgentBookWidth,
  saveAgentBookWidth,
} from "@/lib/agent-book-width";
import {
  clampChatPanelWidth,
  loadChatPanelWidth,
  saveChatPanelWidth,
} from "@/lib/chat-panel-width";
import {
  isAssistantWorkspaceMode,
  resolveReaderMode,
  type ReaderMode,
} from "@/lib/reader-mode";
import { resolveReaderLayout } from "@/lib/reader-layout";
import { quoteTargetHref } from "@/lib/toc-items";
import { useReaderTts } from "@/lib/use-reader-tts";
import { isFindShortcut } from "@/lib/reader-paging";
import { FinishBookPrompt } from "@/components/FinishBookPrompt";
import { KosyncPrompt } from "@/components/KosyncPrompt";
import { Notice, NoticeStack } from "@/components/Notice";
import { ReadingLogSyncNotice } from "@/components/stats/ReadingLogSyncNotice";
import { UpdateBanner } from "@/components/UpdateBanner";
import { useAutoUpdateCheck } from "@/lib/app-update";

/** The side panel floats this far in from its cell's edges (Tailwind `2`). */
const SIDE_PANEL_INSET_PX = 16;

const READER_PILL_CLASS =
  "flex items-center gap-0.5 rounded-xl bg-popover/85 p-1 shadow-soft backdrop-blur-xl";

function App() {
  const { t } = useT();
  const macFullscreen = useMacFullscreen();
  const titlebarDrag = useTitlebarWindowDrag();
  const syncScheduler = useSyncScheduler();
  useAutoUpdateCheck();
  const [view, setView] = useState<"library" | "reader">("library");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(true);
  const [readerMode, setReaderMode] = useState<ReaderMode>("reader");
  const [sessionRailOpen, setSessionRailOpen] = useState(true);
  const [bookCollapsed, setBookCollapsed] = useState(false);
  const [chatWidth, setChatWidth] = useState(loadChatPanelWidth);
  const [agentBookWidth, setAgentBookWidth] = useState(loadAgentBookWidth);
  // Contents and Annotations share one side panel, switched by tab.
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [sidePanelTab, setSidePanelTab] = useState<ReaderSidePanelTab>("toc");
  const [openGuideCard, setOpenGuideCard] = useState<{
    stepIndex: number;
    x: number;
    y: number;
    passage?: string;
  } | null>(null);
  const [guideNotice, setGuideNotice] = useState<{ tone?: "error"; message: string } | null>(null);
  const [tocWidth, setTocWidth] = useState(loadTocWidth);
  // Bumped by Ctrl/⌘+F so the search field takes focus even when already open.
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const session = useReaderSession({
    onOpened: (context) => {
      setReaderMode(resolveReaderMode(context.lastReaderMode));
      const layout = resolveReaderLayout(context.lastLayout);
      setChatCollapsed(layout.chatCollapsed);
      setSessionRailOpen(layout.sessionRailOpen);
      setBookCollapsed(layout.bookCollapsed);
      setView("reader");
    },
  });
  const {
    readerRef,
    fileData,
    currentBook,
    bookTitle,
    progress,
    chapterLabel,
    chapterNav,
    chapterTicks,
    readerHistory,
    annotations,
    toc,
    tocExpanded,
    styleState,
    globalTheme,
    flushReadingState,
    reportPersistenceError,
    schedulePersistLayout,
    goToChapterHref,
    bookSearch,
    readingStatus,
    kosync,
  } = session;
  const bookImport = useBookImport();
  const isWorkspaceMode = isAssistantWorkspaceMode(readerMode);
  const bookHidden = isWorkspaceMode && bookCollapsed;
  const tts = useReaderTts({
    readerRef,
    bookHidden,
    fileKey: fileData?.bookId ?? null,
  });
  useEffect(() => {
    session.readingTracker.setTtsPlaying(tts.status === "playing");
  }, [session.readingTracker, tts.status]);
  const chatRef = useRef<ChatWorkspaceHandle>(null);
  const guideRef = useRef<GuideWorkspaceHandle>(null);
  const pendingGuideActionRef = useRef<
    | { kind: "guideTo"; selection: GuideSelection }
    | { kind: "guideChapter"; href: string }
    | { kind: "scrollToMessage"; messageIndex: number }
    | null
  >(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const sidePanelRef = useRef<HTMLDivElement>(null);
  const tocResizeRef = useRef<{
    startX: number;
    startWidth: number;
    maxWidth: number;
    releaseCursor: () => void;
  } | null>(null);
  const paneResizeRef = useRef<{
    startX: number;
    startSize: number;
    containerWidth: number;
    releaseCursor: () => void;
  } | null>(null);
  const tocWidthRef = useRef(tocWidth);
  tocWidthRef.current = tocWidth;
  const pendingCaptureRef = useRef<SelectionCapture | null>(null);
  const pendingChapterRef = useRef<string | null>(null);
  const pendingQuoteRef = useRef<{ href: string; quote: string; block?: GuideBlockTarget } | null>(null);
  const closingRef = useRef(false);
  // Closing waits on the final save and Sync push (up to several seconds);
  // say so, or the close button looks broken.
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        if (closingRef.current) return;
        closingRef.current = true;
        setClosing(true);
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          const outcome = await Promise.race([
            flushReadingState().then(() => "flushed" as const),
            new Promise<"timeout">((resolve) => {
              timeout = setTimeout(() => resolve("timeout"), 2_000);
            }),
          ]);
          if (outcome === "timeout") {
            console.warn("Timed out while flushing reading state before close");
          }
        } catch (error) {
          reportPersistenceError(error);
          closingRef.current = false;
          setClosing(false);
          return;
        } finally {
          if (timeout) clearTimeout(timeout);
        }
        // Push what changed since the last pass (the debounced push may not
        // have fired yet), or the next device opened would start from stale
        // reading positions. Never blocks closing for long.
        await pushBeforeLeaving(kosync.flush);
        try {
          embeddedAgentRuntime.closeBook();
          await getCurrentWindow().destroy();
        } catch (error) {
          reportPersistenceError(error);
          closingRef.current = false;
          setClosing(false);
        }
      })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => console.error("Failed to register close handler:", error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [flushReadingState, kosync.flush, reportPersistenceError]);

  // Android tablets get this shell too: there the app never closes, it goes
  // to the background, so that's when pending changes are pushed.
  usePlatformLifecycle({
    flush: flushReadingState,
    flushKosync: kosync.flush,
    syncOnReturn: syncScheduler.syncOnReturn,
  });

  // Escape closes overlay drawers. Page turning lives in ReaderView
  // (chapter iframe + host); do not handle ArrowLeft/ArrowRight here.
  useEffect(() => {
    if (view !== "reader" || !sidePanelOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      // The panel's own fields (search) have nothing to undo with Esc.
      const inPanel = sidePanelRef.current?.contains(target) ?? false;
      if (
        !inPanel &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      )
        return;
      if (e.key === "Escape") {
        e.preventDefault();
        setSidePanelOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [view, sidePanelOpen]);

  // A persisted width may exceed the current reader container (e.g. the window
  // was resized smaller since the width was saved); clamp it back on open so
  // the drawer and its resize handle never leave the container.
  useEffect(() => {
    if (!sidePanelOpen) return;
    const container = sidePanelRef.current?.parentElement;
    const containerWidth = container?.getBoundingClientRect().width;
    const maxWidth =
      containerWidth == null ? undefined : containerWidth - 2 * SIDE_PANEL_INSET_PX;
    if (maxWidth != null && maxWidth > 0 && tocWidthRef.current > maxWidth) {
      setTocWidth(clampTocWidth(tocWidthRef.current, maxWidth));
    }
  }, [sidePanelOpen]);

  const handleOpenBook = session.openBook;

  useOpenPaths({
    importPaths: (paths) => bookImport.importFromPaths(paths, { suppressDuplicateNotice: true }),
    openBook: handleOpenBook,
    onError: (error) => {
      console.error("open-paths error:", error);
      bookImport.pushNotice({
        kind: "error",
        message: t("reader.openFileFailed", { message: invokeErrorMessage(error) }),
      });
    },
  });

  // "Open with" and shares on Android tablets (a no-op on desktop).
  useIncomingBooks({
    importIncoming: (books) => bookImport.importIncoming(books, { suppressDuplicateNotice: true }),
    openBook: handleOpenBook,
  });

  const handleBackToLibrary = useCallback(async () => {
    if (!(await session.closeBook())) return;
    tts.stop();
    setView("library");
    setSidePanelOpen(false);
    setSidePanelTab("toc");
    setReaderMode("reader");
    setChatCollapsed(true);
    setSessionRailOpen(true);
    setBookCollapsed(false);
  }, [session.closeBook, tts.stop]);

  const handleSelectionCapture = useCallback((capture: SelectionCapture) => {
    if (readerMode === "guide") {
      if (bookCollapsed) return;
      guideRef.current?.fillInput(capture.text, capture.chapterHref);
      return;
    }
    if (readerMode === "agent") {
      if (bookCollapsed) return;
      chatRef.current?.fillInput(capture.text, capture.chapterHref);
      return;
    }
    if (chatCollapsed) {
      pendingCaptureRef.current = capture;
      setChatCollapsed(false);
      schedulePersistLayout({
        chatCollapsed: false,
        bookCollapsed,
        sessionRailOpen,
      });
      return;
    }
    if (chatRef.current) {
      chatRef.current.fillInput(capture.text, capture.chapterHref);
    } else {
      pendingCaptureRef.current = capture;
    }
  }, [bookCollapsed, chatCollapsed, readerMode, schedulePersistLayout, sessionRailOpen]);

  const handleReaderModeChange = useCallback(
    (mode: ReaderMode) => {
      setReaderMode(mode);
      session.rememberReaderMode(mode);
    },
    [session.rememberReaderMode],
  );

  // Read up to a selection in Guide mode (switching into Guide mode if needed).
  const handleGuideTo = useCallback((selection: GuideSelection) => {
    if (readerMode !== "guide") {
      pendingGuideActionRef.current = { kind: "guideTo", selection };
      handleReaderModeChange("guide");
      return;
    }
    guideRef.current?.guideTo(selection);
  }, [handleReaderModeChange, readerMode]);

  // Start or jump guided reading directly to a chapter picked from the TOC.
  const handleGuideChapter = useCallback((href: string) => {
    setSidePanelOpen(false);
    if (readerMode !== "guide") {
      pendingGuideActionRef.current = { kind: "guideChapter", href };
      handleReaderModeChange("guide");
      return;
    }
    guideRef.current?.guideChapter(href);
  }, [handleReaderModeChange, readerMode]);

  useEffect(() => {
    if (readerMode !== "guide") return;
    const action = pendingGuideActionRef.current;
    if (!action) return;
    pendingGuideActionRef.current = null;
    const frame = requestAnimationFrame(() => {
      if (action.kind === "guideTo") guideRef.current?.guideTo(action.selection);
      else if (action.kind === "guideChapter") guideRef.current?.guideChapter(action.href);
      else if (action.kind === "scrollToMessage") guideRef.current?.scrollToMessage(action.messageIndex);
    });
    return () => cancelAnimationFrame(frame);
  }, [readerMode]);

  useLayoutEffect(() => {
    if (chatCollapsed) return;
    const pending = pendingCaptureRef.current;
    if (!pending) return;
    pendingCaptureRef.current = null;
    chatRef.current?.fillInput(pending.text, pending.chapterHref);
  }, [chatCollapsed]);

  const handleCloseSettings = useCallback(async () => {
    try {
      await flushReadingState();
    } catch {
      return;
    }
    setSettingsOpen(false);
  }, [flushReadingState]);

  // Workspace modes: a chapter picked from the TOC reveals a collapsed Book pane
  // first, then jumps once it is visible.
  const handleTocGoTo = useCallback((href: string) => {
    setSidePanelOpen(false);
    if (isWorkspaceMode && bookCollapsed) {
      pendingChapterRef.current = href;
      setBookCollapsed(false);
      schedulePersistLayout({ chatCollapsed, bookCollapsed: false, sessionRailOpen });
      return;
    }
    goToChapterHref(href);
  }, [bookCollapsed, chatCollapsed, goToChapterHref, isWorkspaceMode, schedulePersistLayout, sessionRailOpen]);

  useEffect(() => {
    if (bookCollapsed) return;
    const href = pendingChapterRef.current;
    if (!href) return;
    pendingChapterRef.current = null;
    // Let the pane lay out before foliate navigates inside it.
    const frame = requestAnimationFrame(() => goToChapterHref(href));
    return () => cancelAnimationFrame(frame);
  }, [bookCollapsed, goToChapterHref]);

  const handleSaveGuideStepNote = useCallback(
    (step: GuideStepNode) => {
      const cfi = readerRef.current?.getLocation()?.cfi ?? currentBook?.lastCfi;
      if (!cfi) {
        setGuideNotice({
          tone: "error",
          message: t("guide.stepSaveNoteFailed", { message: "No reading location available" }),
        });
        return;
      }
      session.handleAddHighlight({
        cfi,
        ...buildGuideStepNote(step),
      });
      setGuideNotice({ message: t("guide.stepSavedNote") });
    },
    [currentBook?.lastCfi, readerRef, session, t],
  );

  const handleExportGuideMarkdown = useCallback(
    async (doc: GuideDocument) => {
      try {
        const contents = formatGuideExportMarkdown(doc, {
          bookTitle: bookTitle || currentBook?.title || "Litera",
          includeSideQuestions: true,
        });
        const defaultName = defaultGuideExportFileName(bookTitle || currentBook?.title || "litera");
        await invoke("save_text_file", { defaultName, contents });
        setGuideNotice({ message: t("guide.navExportSuccess") });
      } catch (error) {
        const msg = invokeErrorMessage(error);
        if (/cancelled|No file selected/i.test(msg)) return;
        setGuideNotice({ tone: "error", message: t("guide.navExportFailed", { message: msg }) });
      }
    },
    [bookTitle, currentBook?.title, t],
  );

  const handleExportArchivedGuide = useCallback(
    async (archived: AgentSessionSummary) => {
      const currentBookId = fileData?.bookId;
      if (!currentBookId) return;
      try {
        const snapshot = await guideController.loadGuideSession(currentBookId, archived.id);
        if (!snapshot) return;
        const doc = projectGuideDocument({
          bookId: snapshot.bookId,
          sessionId: snapshot.sessionId,
          messages: snapshot.messages,
          branchAnchors: snapshot.anchors,
          branchNavigation: snapshot.navigation,
          sideThreads: snapshot.sideThreads,
          stepRevisions: snapshot.stepRevisions,
        });
        const baseTitle = bookTitle || currentBook?.title || "Litera";
        const exportTitle = archived.title.trim()
          ? `${baseTitle} - ${archived.title.trim()}`
          : baseTitle;
        const contents = formatGuideExportMarkdown(doc, {
          bookTitle: exportTitle,
          includeSideQuestions: true,
        });
        const defaultName = defaultGuideExportFileName(exportTitle);
        await invoke("save_text_file", { defaultName, contents });
        setGuideNotice({ message: t("guide.navExportSuccess") });
      } catch (error) {
        const msg = invokeErrorMessage(error);
        if (/cancelled|No file selected/i.test(msg)) return;
        setGuideNotice({ tone: "error", message: t("guide.navExportFailed", { message: msg }) });
      }
    },
    [bookTitle, currentBook?.title, fileData?.bookId, t],
  );

  const {
    tocProgress: guideProgress,
    bookToc: guideBookToc,
    pageMarks: guideMarks,
    cards: guideCards,
    hasGuide,
  } = useGuideDocument(fileData?.bookId ?? "", toc);

  // A Citation's "Open in Book": reveal a collapsed Agent-mode Book pane
  // first, then jump once it is visible.
  const handleOpenQuote = useCallback(
    (location: QuoteLocation, quote: string, block?: GuideBlockTarget) => {
      const target = location.href;
      if (!target) return;
      const href = quoteTargetHref(toc, target);
      if (isWorkspaceMode && bookCollapsed) {
        pendingQuoteRef.current = { href, quote, block };
        setBookCollapsed(false);
        schedulePersistLayout({ chatCollapsed, bookCollapsed: false, sessionRailOpen });
        return;
      }
      void readerRef.current?.goToQuote(href, quote, block);
    },
    [bookCollapsed, chatCollapsed, isWorkspaceMode, readerRef, schedulePersistLayout, sessionRailOpen, toc],
  );

  useEffect(() => {
    if (bookCollapsed) return;
    const pending = pendingQuoteRef.current;
    if (!pending) return;
    pendingQuoteRef.current = null;
    // Let the pane lay out before foliate navigates inside it.
    const frame = requestAnimationFrame(() => {
      void readerRef.current?.goToQuote(pending.href, pending.quote, pending.block);
    });
    return () => cancelAnimationFrame(frame);
  }, [bookCollapsed, readerRef]);

  useEffect(
    () => () => {
      tocResizeRef.current?.releaseCursor();
      paneResizeRef.current?.releaseCursor();
    },
    [],
  );

  const startTocResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const drawer = sidePanelRef.current;
    if (!drawer) return;
    const container = drawer.parentElement;
    const maxWidth =
      (container?.getBoundingClientRect().width ?? window.innerWidth) - 2 * SIDE_PANEL_INSET_PX;
    tocResizeRef.current?.releaseCursor();
    tocResizeRef.current = {
      startX: e.clientX,
      startWidth: drawer.getBoundingClientRect().width,
      maxWidth,
      releaseCursor: lockColResizeCursor(),
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, []);

  const onTocResizeMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const state = tocResizeRef.current;
    if (!state) return;
    setTocWidth(clampTocWidth(state.startWidth + (e.clientX - state.startX), state.maxWidth));
  }, []);

  const endTocResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const state = tocResizeRef.current;
    if (!state) return;
    tocResizeRef.current = null;
    state.releaseCursor();
    const next = clampTocWidth(state.startWidth + (e.clientX - state.startX), state.maxWidth);
    setTocWidth(next);
    saveTocWidth(next);
  }, []);

  const cancelTocResize = useCallback(() => {
    tocResizeRef.current?.releaseCursor();
    tocResizeRef.current = null;
  }, []);

  const startPaneResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const container = shellRef.current;
    if (!container) return;
    const containerWidth = container.getBoundingClientRect().width;
    if (containerWidth <= 0) return;
    paneResizeRef.current?.releaseCursor();
    paneResizeRef.current = {
      startX: e.clientX,
      startSize: readerMode === "reader" ? chatWidth : agentBookWidth,
      containerWidth,
      releaseCursor: lockColResizeCursor(),
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, [agentBookWidth, chatWidth, readerMode]);

  const onPaneResizeMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const state = paneResizeRef.current;
    if (!state) return;
    const next =
      state.startSize + ((state.startX - e.clientX) / state.containerWidth) * 100;
    if (readerMode === "reader") setChatWidth(clampChatPanelWidth(next));
    else setAgentBookWidth(clampAgentBookWidth(next));
  }, [readerMode]);

  const endPaneResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const state = paneResizeRef.current;
    if (!state) return;
    paneResizeRef.current = null;
    state.releaseCursor();
    const next =
      state.startSize + ((state.startX - e.clientX) / state.containerWidth) * 100;
    if (readerMode === "reader") {
      const width = clampChatPanelWidth(next);
      setChatWidth(width);
      saveChatPanelWidth(width);
    } else {
      const width = clampAgentBookWidth(next);
      setAgentBookWidth(width);
      saveAgentBookWidth(width);
    }
  }, [readerMode]);

  const cancelPaneResize = useCallback(() => {
    paneResizeRef.current?.releaseCursor();
    paneResizeRef.current = null;
  }, []);

  const jumpToAnnotation = useCallback(async (cfi: string, fraction?: number) => {
    await session.jumpToCfi(cfi, fraction);
    setSidePanelOpen(false);
  }, [session.jumpToCfi]);

  const handleJumpBookmark = useCallback(
    (bookmark: BookmarkRecord) => {
      void jumpToAnnotation(bookmark.cfi, bookmark.fraction);
    },
    [jumpToAnnotation],
  );

  const handleJumpHighlight = useCallback(
    (highlight: HighlightRecord) => {
      void jumpToAnnotation(highlight.cfi);
    },
    [jumpToAnnotation],
  );

  const sideCollapsed = readerMode === "reader" ? chatCollapsed : bookCollapsed;
  const sideWidth = readerMode === "reader" ? chatWidth : agentBookWidth;
  const chatHidden = readerMode === "reader" && chatCollapsed;
  const editingBook = view === "reader" && session.editingBook;
  const settingsDialog = (
    <SettingsDialog
      open={settingsOpen}
      onClose={() => void handleCloseSettings()}
      bookTitle={editingBook ? bookTitle || null : null}
      hasBook={editingBook}
      styleState={styleState}
      onTypographyChange={session.handleTypographyChange}
      onRestoreDefault={session.handleRestoreDefault}
      overriddenKeys={editingBook ? session.overriddenKeys : []}
      theme={globalTheme}
      onThemeChange={session.setGlobalTheme}
      onReaderFlowChange={session.setReaderFlow}
      beforeUpdateRestart={flushReadingState}
    />
  );

  // Reading mode: the side panel is a drawer over the Book. Agent mode: it
  // opens over the Session.
  // Annotations jump the Book, so showing them reveals a collapsed Book pane.
  const revealBookForAnnotations = () => {
    if (!bookCollapsed) return;
    setBookCollapsed(false);
    schedulePersistLayout({
      chatCollapsed,
      bookCollapsed: false,
      sessionRailOpen,
    });
  };
  const handleSidePanelTabChange = (tab: ReaderSidePanelTab) => {
    setSidePanelTab(tab);
    if (tab !== "toc") revealBookForAnnotations();
  };
  const openBookSearch = () => {
    setSidePanelTab("search");
    setSidePanelOpen(true);
    setSearchFocusToken((n) => n + 1);
    revealBookForAnnotations();
  };
  const openBookSearchRef = useRef(openBookSearch);
  openBookSearchRef.current = openBookSearch;

  // Ctrl/⌘+F finds in the open Book. Keys typed inside the chapter never
  // reach the window; ReaderView forwards those through onFindRequest.
  useEffect(() => {
    if (view !== "reader") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isFindShortcut(e)) return;
      // Another dialog (settings) owns the keyboard while it is open.
      if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      e.preventDefault();
      openBookSearchRef.current();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [view]);

  // Paginated, the bars float in the page's own 48px margins (foliate's default),
  // clear of the text, so the Book runs the window's full height. Scrolled text
  // would pass under them, so there they keep their own rows, as in Agent mode.
  const floatingChrome =
    view !== "library" && readerMode === "reader" && session.readerFlow === "paginated";

  const sidePanel = sidePanelOpen ? (
    <>
      {/* Clicking outside closes the panel; the book stays fully legible. */}
      <button
        type="button"
        className="absolute inset-0 z-20 cursor-default"
        aria-label={
          sidePanelTab === "toc"
            ? t("reader.closeToc")
            : sidePanelTab === "search"
              ? t("search.close")
              : t("reader.closeAnnotations")
        }
        onClick={() => setSidePanelOpen(false)}
      />
      <div
        ref={sidePanelRef}
        className={cn(
          "reader-drawer-in absolute left-4 z-30 overflow-hidden rounded-2xl bg-popover shadow-float",
          floatingChrome ? "top-14 bottom-4" : "inset-y-2",
        )}
        style={{ width: tocWidth }}
      >
        <ReaderSidePanel
          tab={sidePanelTab}
          onTabChange={handleSidePanelTabChange}
          actions={
            sidePanelTab === "toc" ? (
              <TocSidebarActions
                onExpandAll={session.handleTocExpandAll}
                onCollapseAll={session.handleTocCollapseAll}
              />
            ) : null
          }
        >
          {sidePanelTab === "toc" ? (
            <TocSidebar
              toc={toc}
              currentHref={progress.chapterHref}
              expanded={tocExpanded}
              onToggle={session.handleTocToggle}
              onGoTo={handleTocGoTo}
              guideProgress={guideProgress}
              onGuideChapter={hasGuide ? handleGuideChapter : undefined}
            />
          ) : sidePanelTab === "search" ? (
            <BookSearchPanel
              query={bookSearch.query}
              onQueryChange={bookSearch.setQuery}
              onSubmit={bookSearch.submit}
              onStep={bookSearch.step}
              onSelect={bookSearch.select}
              onClear={bookSearch.reset}
              results={bookSearch.results}
              status={bookSearch.status}
              activeCfi={bookSearch.activeCfi}
              focusToken={searchFocusToken}
            />
          ) : (
            <AnnotationsSidebar
              bookmarks={annotations.bookmarks}
              highlights={annotations.highlights}
              onAddBookmark={session.handleAddBookmark}
              onJumpBookmark={handleJumpBookmark}
              onDeleteBookmark={session.handleDeleteBookmark}
              onJumpHighlight={handleJumpHighlight}
              onDeleteHighlight={session.handleDeleteHighlight}
            />
          )}
        </ReaderSidePanel>
      </div>
      <div
        className={cn(
          "absolute z-40 w-1.5 cursor-col-resize touch-none select-none bg-transparent hover:bg-primary/30",
          floatingChrome ? "top-14 bottom-4" : "inset-y-2",
        )}
        style={{ left: SIDE_PANEL_INSET_PX + tocWidth - 3 }}
        role="separator"
        aria-orientation="vertical"
        onPointerDown={startTocResize}
        onPointerMove={onTocResizeMove}
        onPointerUp={endTocResize}
        onPointerCancel={cancelTocResize}
      />
    </>
  ) : null;

  const sidePanelButton = (
    <Button
      size="icon-sm"
      variant={sidePanelOpen ? "secondary" : "ghost"}
      onClick={() => {
        const next = !sidePanelOpen;
        setSidePanelOpen(next);
        if (next && sidePanelTab !== "toc") revealBookForAnnotations();
      }}
      aria-label={t("reader.sidePanel")}
      aria-expanded={sidePanelOpen}
    >
      <List />
    </Button>
  );

  // Only the plain reading view fades its bars: any open panel or Read aloud
  // is something the reader is working with.
  const { idle: chromeIdle, wake: wakeChrome } = useIdleChrome(
    view !== "library" &&
      readerMode === "reader" &&
      chatCollapsed &&
      !sidePanelOpen &&
      !settingsOpen &&
      tts.status === "idle",
  );
  const chromeFadeClass = cn(
    "transition-opacity duration-300 motion-reduce:transition-none",
    chromeIdle && "opacity-0",
  );

  const appNotices = (
    <>
      <ReadingLogSyncNotice />
      {session.persistenceError && (
        <Notice
          tone="error"
          message={t("reader.persistFailed", { message: session.persistenceError })}
          onDismiss={session.clearPersistenceError}
        />
      )}
      {syncScheduler.persistentFailure && (
        <Notice
          message={t("sync.failureNotice", { message: syncScheduler.persistentFailure })}
          onDismiss={syncScheduler.clearPersistentFailure}
        />
      )}
      <BookImportNotices
        notices={bookImport.notices}
        dismissNotice={bookImport.dismissNotice}
        onOpenBook={handleOpenBook}
        actionDisabled={bookImport.importing}
      />
    </>
  );

  if (view === "library") {
    return (
      <main className="flex h-screen flex-col bg-sidebar text-foreground">
      {closing && (
        <div
          role="status"
          className="fixed inset-0 z-[var(--z-blocking)] flex items-center justify-center bg-background/70 backdrop-blur-sm"
        >
          <div className="flex items-center gap-2 rounded-2xl bg-popover px-4 py-3 text-sm text-popover-foreground shadow-float">
            <Loader2 className="size-4 animate-spin" />
            {t("window.closing")}
          </div>
        </div>
      )}
        <LibraryView
          onOpenBook={handleOpenBook}
          openingBookId={session.openingBookId}
          onOpenSettings={() => setSettingsOpen(true)}
          macFullscreen={macFullscreen}
          appNotices={
            <>
              {appNotices}
              <UpdateBanner beforeRestart={flushReadingState} />
            </>
          }
        />
        {settingsDialog}
        <BookImportConfirmDialog
          confirmOpen={bookImport.confirmOpen}
          confirmRequest={bookImport.confirmRequest}
          settleConfirm={bookImport.settleConfirm}
        />
      </main>
    );
  }

  const modeButtons = (
    <div
      role="group"
      aria-label={t("reader.mode")}
      className={cn(
        "flex items-center gap-0.5",
        isWorkspaceMode && "rounded-lg bg-muted/90 p-[3px]",
      )}
    >
      {(["reader", "guide", "agent"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          aria-pressed={readerMode === mode}
          onClick={() => {
            if (readerMode !== mode) handleReaderModeChange(mode);
          }}
          className={cn(
            "transition-[color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
            isWorkspaceMode
              ? "h-7 rounded-sm px-3 text-xs"
              : "h-8 rounded-md px-2.5 text-xs",
            readerMode === mode
              ? isWorkspaceMode
                ? "bg-background font-medium text-foreground shadow-control"
                : "bg-secondary font-medium text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(
            mode === "reader"
              ? "settings.defaultMode.reader"
              : mode === "guide"
                ? "settings.defaultMode.guide"
                : "settings.defaultMode.agent",
          )}
        </button>
      ))}
    </div>
  );

  return (
    <main
      // Pure reading rests directly on --page; Guide and Agent workspaces use --sidebar so
      // the navigation rail sits on the base tone and the document & Book panes float cleanly.
      // See ADR 2026-12-25-workspace-and-mobile-layout-polish.
      className={cn(
        "relative flex h-screen flex-col text-foreground",
        isWorkspaceMode ? "bg-sidebar" : "bg-page",
      )}
      onPointerMove={wakeChrome}
      onFocusCapture={wakeChrome}
    >
      <NoticeStack>
        {appNotices}
        {guideNotice && (
          <Notice
            tone={guideNotice.tone}
            message={guideNotice.message}
            onDismiss={() => setGuideNotice(null)}
          />
        )}
        {/* Cleared by the next read-aloud action, so there is nothing to dismiss. */}
        {tts.error && <Notice tone="error" message={tts.error} />}
      </NoticeStack>
      {/* Top toolbar: floating concentric pills in Reader mode; integrated flush workspace bar in Guide/Agent. */}
      <header
        data-reader-chrome
        className={cn(
          titlebarClassName({ bordered: false, trafficLightInset: !macFullscreen }),
          chromeFadeClass,
          floatingChrome && "absolute inset-x-0 top-0 z-40",
        )}
      >
        {isWorkspaceMode ? (
          <>
            <div className="flex min-w-0 flex-1 basis-0 items-center gap-1 self-stretch">
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => void handleBackToLibrary()}
                aria-label={t("reader.backToLibrary")}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon-sm"
                variant={sessionRailOpen ? "secondary" : "ghost"}
                onClick={() => {
                  const next = !sessionRailOpen;
                  setSessionRailOpen(next);
                  schedulePersistLayout({
                    chatCollapsed,
                    bookCollapsed,
                    sessionRailOpen: next,
                  });
                }}
                aria-label={readerMode === "guide" ? t("guide.navTitle") : t("chat.sessions")}
                aria-pressed={sessionRailOpen}
              >
                <PanelLeft />
              </Button>
              <Tip label={bookTitle} side="bottom">
                <h1
                  className="min-w-0 shrink truncate px-1.5 select-none text-sm font-medium"
                  data-titlebar-drag
                  {...titlebarDrag}
                >
                  {shortBookTitle(bookTitle)}
                </h1>
              </Tip>
              <div
                className="min-h-0 min-w-0 flex-1 select-none self-stretch"
                data-titlebar-drag
                {...titlebarDrag}
              />
            </div>

            {modeButtons}

            <div className="flex flex-1 basis-0 items-center justify-end gap-1 self-stretch">
              <div
                className="min-h-0 min-w-0 flex-1 select-none self-stretch"
                data-titlebar-drag
                {...titlebarDrag}
              />
              {!bookHidden && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={bookHidden}
                  aria-label={
                    tts.status === "playing" ? t("reader.ttsPause") : t("reader.ttsPlay")
                  }
                  onClick={() => tts.toggle()}
                >
                  {tts.status === "playing" ? <Pause /> : <Volume2 />}
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => setSettingsOpen(true)}
                aria-label={t("reader.fontAndTheme")}
              >
                <Type />
              </Button>
              {sidePanelButton}
              <Button
                size="icon-sm"
                variant={bookCollapsed ? "ghost" : "secondary"}
                onClick={() => {
                  const next = !bookCollapsed;
                  setBookCollapsed(next);
                  schedulePersistLayout({
                    chatCollapsed,
                    bookCollapsed: next,
                    sessionRailOpen,
                  });
                }}
                aria-label={bookCollapsed ? t("reader.showBook") : t("reader.hideBook")}
              >
                <BookText />
              </Button>
              <WindowControls />
            </div>
          </>
        ) : (
          <>
            <div className={cn(READER_PILL_CLASS, "min-w-0 shrink")}>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => void handleBackToLibrary()}
                aria-label={t("reader.backToLibrary")}
              >
                <ChevronLeft />
              </Button>
              {sidePanelButton}
              <Tip label={bookTitle} side="bottom">
                <h1
                  className="min-w-0 shrink truncate pr-2.5 pl-1 select-none text-sm font-medium"
                  data-titlebar-drag
                  {...titlebarDrag}
                >
                  {shortBookTitle(bookTitle)}
                </h1>
              </Tip>
            </div>
            <div
              className="min-h-0 min-w-0 flex-1 select-none self-stretch"
              data-titlebar-drag
              {...titlebarDrag}
            />
            <div className={READER_PILL_CLASS}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={
                  tts.status === "playing" ? t("reader.ttsPause") : t("reader.ttsPlay")
                }
                onClick={() => tts.toggle()}
              >
                {tts.status === "playing" ? <Pause /> : <Volume2 />}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => setSettingsOpen(true)}
                aria-label={t("reader.fontAndTheme")}
              >
                <Type />
              </Button>
              <span aria-hidden className="mx-1 h-4 w-px bg-border" />
              {modeButtons}
              <Button
                size="icon-sm"
                variant={chatCollapsed ? "ghost" : "secondary"}
                onClick={() => {
                  const next = !chatCollapsed;
                  setChatCollapsed(next);
                  schedulePersistLayout({
                    chatCollapsed: next,
                    bookCollapsed,
                    sessionRailOpen,
                  });
                }}
                aria-label={chatCollapsed ? t("reader.showChat") : t("reader.hideChat")}
              >
                <MessageSquare />
              </Button>
            </div>
            <WindowControls />
          </>
        )}
      </header>

      {/* Same two cells; mode only swaps grid-template-areas. */}
      <div
        ref={shellRef}
        data-testid="reader-shell"
        className="relative grid flex-1 overflow-hidden"
        style={{
          gridTemplateAreas: readerMode === "reader" ? '"book chat"' : '"chat book"',
          gridTemplateColumns: sideCollapsed ? "1fr 0px" : `1fr ${sideWidth}%`,
        }}
      >
        <div
          data-testid="reader-book-cell"
          hidden={bookHidden}
          className={
            bookHidden
              ? "min-h-0 min-w-0 flex-col overflow-hidden"
              : isWorkspaceMode
                ? // Mirrors the docked chat in reading mode: beside the assistant
                  // workspace, the Book floats as a soft card on the --sidebar ground.
                  "relative mb-2 mr-2 ml-1 flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-page shadow-soft"
                : "relative flex min-h-0 min-w-0 flex-col overflow-hidden"
          }
          style={{ gridArea: "book" }}
        >
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {fileData && (
              <ReaderView
                ref={readerRef}
                fileData={fileData}
                onRelocate={session.handleRelocate}
                onReaderActivity={session.readingTracker.activity}
                onSelectionCapture={handleSelectionCapture}
                onGuideTo={hasGuide ? handleGuideTo : undefined}
                guideMarks={guideMarks}
                onViewGuideCard={guideCards.length > 0 ? setOpenGuideCard : undefined}
                onHighlight={session.handleAddHighlight}
                onUpdateHighlight={session.handleUpdateHighlight}
                onDeleteHighlight={session.handleDeleteHighlight}
                highlights={annotations.highlights}
                initialFraction={currentBook?.lastFraction}
                initialCfi={currentBook?.lastCfi}
                onBookReady={session.handleBookReady}
                onTtsToggle={tts.toggle}
                ttsActive={tts.status !== "idle"}
                onHistoryChange={session.setReaderHistory}
                onFindRequest={() => openBookSearchRef.current()}
                keysDisabled={bookHidden}
                onUserRelocate={tts.onUserRelocate}
                stylesCss={session.stylesCss}
                columnCount={styleState.columnCount}
                flow={session.readerFlow}
              />
            )}
            {kosync.prompt && (
              <KosyncPrompt
                prompt={kosync.prompt}
                onJump={kosync.accept}
                onStay={kosync.dismiss}
              />
            )}
            {readingStatus.finishPromptOpen && (
              <FinishBookPrompt
                onMarkFinished={() => void readingStatus.markFinished()}
                onDismiss={readingStatus.dismissFinishPrompt}
              />
            )}
            {openGuideCard && guideCards[openGuideCard.stepIndex] && (
              <PageGuideCard
                card={guideCards[openGuideCard.stepIndex]}
                x={openGuideCard.x}
                y={openGuideCard.y}
                passage={openGuideCard.passage}
                onClose={() => setOpenGuideCard(null)}
                onOpenInGuide={(messageIndex) => {
                  if (readerMode !== "guide") {
                    pendingGuideActionRef.current = { kind: "scrollToMessage", messageIndex };
                    handleReaderModeChange("guide");
                  } else {
                    guideRef.current?.scrollToMessage(messageIndex);
                  }
                }}
                onAskPassage={(passage) => {
                  handleSelectionCapture({ text: passage, chapterHref: progress.chapterHref });
                }}
              />
            )}
            {readerMode === "reader" && sidePanel}
          </div>
          {tts.status !== "idle" ? (
            <ReaderTtsBar
              playing={tts.status === "playing"}
              rate={tts.rate}
              voiceURI={tts.voiceURI}
              voices={tts.voices}
              onPause={tts.pause}
              onPlay={tts.play}
              onStop={tts.stop}
              onRate={tts.setRate}
              onVoice={tts.setVoice}
            />
          ) : null}
          <ReaderProgressBar
            className={cn(
              chromeFadeClass,
              // Read aloud's bar sits above it and takes a row, so it stays in flow too.
              floatingChrome && tts.status === "idle" && "absolute inset-x-0 bottom-0 z-10",
            )}
            fraction={progress.fraction}
            chapterLabel={chapterLabel}
            ticks={chapterTicks}
            onSeek={session.seekProgress}
            onPrevChapter={session.handlePrevChapter}
            onNextChapter={session.handleNextChapter}
            canPrevChapter={chapterNav.canPrev}
            canNextChapter={chapterNav.canNext}
            previewLabelAt={(frac) => readerRef.current?.previewLabelAt(frac)}
            canGoBack={readerHistory.canGoBack && !readerHistory.readOn}
            canGoForward={readerHistory.canGoForward && !readerHistory.readOn}
            onBack={() => readerRef.current?.goBack()}
            onForward={() => readerRef.current?.goForward()}
          />
        </div>
        <div
          data-testid="reader-chat-cell"
          hidden={chatHidden}
          className={
            !chatHidden && readerMode === "reader"
              ? cn(
                  "relative h-full min-h-0 min-w-0 overflow-hidden pr-2 pb-2 pl-1",
                  floatingChrome ? "pt-14" : "pt-2",
                )
              : cn(
                  "relative h-full min-h-0 min-w-0 overflow-hidden",
                  // With the Book hidden, the workspace reaches the window's edge margin.
                  bookHidden && "pr-1",
                )
          }
          style={{ gridArea: "chat" }}
        >
          {isWorkspaceMode && sidePanel}
          {/* Docked beside the book, the assistant floats as a card; as the
              Guide or Agent workspace it fills its cell edge to edge. */}
          <div
            data-testid="reader-chat-card"
            className={
              readerMode === "reader"
                ? "h-full overflow-hidden rounded-2xl bg-card shadow-soft"
                : "h-full"
            }
          >
            {readerMode === "guide" ? (
              <GuideWorkspace
                ref={guideRef}
                bookToc={guideBookToc}
                currentChapterHref={progress.chapterHref}
                onOpenQuote={handleOpenQuote}
                bookId={fileData?.bookId ?? ""}
                variant="workspace"
                navRailOpen={sessionRailOpen}
                extraStepActions={(step) =>
                  step.explanation.trim()
                    ? [
                        {
                          id: "save-note",
                          label: t("guide.stepSaveNote"),
                          icon: <NotebookPen className="h-3 w-3" />,
                          onClick: handleSaveGuideStepNote,
                        },
                      ]
                    : []
                }
                renderNavRail={(ctx) => (
                  <GuideNavRail
                    toc={toc}
                    bookToc={guideBookToc}
                    tocProgress={guideProgress}
                    document={ctx.document}
                    activeChapterIndex={ctx.activeChapterIndex}
                    archivedSessions={ctx.archivedSessions}
                    viewingArchivedId={ctx.viewingArchivedId}
                    isStreaming={ctx.isStreaming}
                    onScrollToChapter={ctx.onScrollToChapter}
                    onScrollToStep={ctx.onScrollToStep}
                    onScrollToQuestion={ctx.onScrollToQuestion}
                    onGuideChapter={ctx.onGuideChapter}
                    onOpenSettings={ctx.onOpenSettings}
                    onViewArchived={ctx.onViewArchived}
                    onReturnToCanonical={ctx.onReturnToCanonical}
                    onRenameArchived={ctx.onRenameArchived}
                    onDeleteArchived={ctx.onDeleteArchived}
                    onRestoreArchived={ctx.onRestoreArchived}
                    onExportArchived={(archived) => void handleExportArchivedGuide(archived)}
                    onExportMarkdown={() => void handleExportGuideMarkdown(ctx.document)}
                  />
                )}
              />
            ) : (
              <ChatWorkspace
                ref={chatRef}
                currentChapterHref={progress.chapterHref}
                onOpenQuote={handleOpenQuote}
                bookId={fileData?.bookId ?? ""}
                variant={readerMode === "agent" ? "workspace" : "docked"}
                sessionRailOpen={sessionRailOpen}
                ordinarySessionsOnly
                onOpenGuideMode={() => handleReaderModeChange("guide")}
              />
            )}
          </div>
        </div>
        {!sideCollapsed && (
          <div
            className="absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none select-none bg-transparent hover:bg-primary/30"
            style={{ left: `calc(100% - ${sideWidth}% - 3px)` }}
            role="separator"
            aria-orientation="vertical"
            aria-label={
              readerMode === "reader" ? t("reader.resizeChat") : t("reader.resizeBook")
            }
            onPointerDown={startPaneResize}
            onPointerMove={onPaneResizeMove}
            onPointerUp={endPaneResize}
            onPointerCancel={cancelPaneResize}
          />
        )}
      </div>
      <UpdateBanner beforeRestart={flushReadingState} />
      {settingsDialog}
      <BookImportConfirmDialog
        confirmOpen={bookImport.confirmOpen}
        confirmRequest={bookImport.confirmRequest}
        settleConfirm={bookImport.settleConfirm}
      />
    </main>
  );
}

export default App;
