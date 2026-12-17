import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  List,
  Moon,
  NotebookPen,
  Search,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  Type,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import { ReaderView, type SelectionCapture } from "@/components/ReaderView";
import { PageGuideCard } from "@/components/PageGuideCard";
import { ReaderFooter } from "@/components/ReaderFooter";
import { TocSidebar, TocSidebarActions } from "@/components/TocSidebar";
import { AnnotationsSidebar } from "@/components/AnnotationsSidebar";
import { BookSearchPanel } from "@/components/BookSearchPanel";
import { FinishBookPrompt } from "@/components/FinishBookPrompt";
import { KosyncPrompt } from "@/components/KosyncPrompt";
import type { QuoteLocation } from "@/agent/book/book-content";
import { guideController } from "@/agent/runtime/guide-controller";
import type { GuideBlockTarget } from "@/lib/guide-marks";
import type { AssistantSheetTab, SheetSnap } from "@/lib/assistant-sheet";
import {
  buildGuideStepNote,
  copyTextToClipboard,
  formatGuideExportMarkdown,
} from "@/lib/guide-export";
import {
  projectGuideDocument,
  type GuideDocument,
  type GuideStepNode,
} from "@/lib/guide-document";
import type { ReaderSession } from "@/lib/use-reader-session";
import { quoteTargetHref } from "@/lib/toc-items";
import { useGuideDocument } from "@/lib/use-guide-document";
import { shortBookTitle } from "@/lib/book-title";
import { invokeErrorMessage } from "@/lib/app-error";
import { READER_FOOTER_POSITIONS, useReaderFooter } from "@/lib/reader-footer";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { APP_BAR_HEIGHT, AppBarIconButton, MobileAppBar } from "@/mobile/MobileAppBar";
import { AssistantSheet, type AssistantSheetHandle } from "@/mobile/AssistantSheet";
import type { AgentSessionSummary, GuideSelection } from "@/types/agent";
import { MobileDrawer } from "@/mobile/MobileDrawer";
import { ReaderQuickSettings } from "@/mobile/ReaderQuickSettings";

export type ReaderPanel = "toc" | "search" | "annotations" | "settings";
type DrawerPanel = Extract<ReaderPanel, "toc" | "annotations">;

/** An icon over a short label: the bottom toolbar's entries. */
function ToolbarTab({
  icon: Icon,
  label,
  onClick,
  pressed,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className="flex h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl text-foreground/80 transition-colors active:bg-foreground/5 motion-reduce:transition-none"
    >
      <span
        className={cn(
          "flex h-8 w-14 items-center justify-center rounded-full transition-colors motion-reduce:transition-none",
          pressed && "bg-primary/10 text-primary",
        )}
      >
        <Icon className="size-[1.375rem]" aria-hidden />
      </span>
      <span className="max-w-full truncate px-1 text-2xs leading-none">{label}</span>
    </button>
  );
}

/**
 * Where you are and a slider to go elsewhere, between previous / next
 * chapter. Dragging previews the chapter under the thumb and jumps on
 * release; after a jump, the way back sits at the start of the row until
 * the reader reads on.
 */
function MobileProgressRow({ session }: { session: ReaderSession }) {
  const { t } = useT();
  const { progress, readerRef } = session;
  const [draft, setDraft] = useState<number | null>(null);
  const fraction = draft ?? progress.fraction;
  const pct = Math.round(fraction * 100);
  const label =
    draft == null ? session.chapterLabel : (readerRef.current?.previewLabelAt(draft) ?? session.chapterLabel);

  const commit = () => {
    if (draft == null) return;
    session.seekProgress(draft);
    setDraft(null);
  };

  const sideButton =
    "flex size-12 shrink-0 items-center justify-center rounded-full text-foreground/80 transition-colors active:bg-foreground/10 disabled:opacity-30 motion-reduce:transition-none [&_svg]:size-5";

  return (
    <div className="px-2 pt-2">
      <div className="flex items-center justify-between gap-3 px-4 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 tabular-nums">{pct}%</span>
      </div>
      <div className="flex items-center">
        {session.readerHistory.canGoBack && !session.readerHistory.readOn ? (
          <button
            type="button"
            className={sideButton}
            aria-label={t("reader.historyBack")}
            onClick={() => readerRef.current?.goBack()}
          >
            <Undo2 aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            className={sideButton}
            aria-label={t("reader.prevChapter")}
            disabled={!session.chapterNav.canPrev}
            onClick={session.handlePrevChapter}
          >
            <SkipBack aria-hidden />
          </button>
        )}
        <input
          type="range"
          min={0}
          max={1000}
          step={1}
          aria-label={t("reader.progress")}
          aria-valuetext={t("reader.progressPreview", { chapter: label, pct })}
          value={Math.round(fraction * 1000)}
          onChange={(event) => setDraft(Number(event.target.value) / 1000)}
          onPointerUp={commit}
          onTouchEnd={commit}
          onKeyUp={commit}
          onBlur={commit}
          style={{ "--range-fill": `${fraction * 100}%` } as CSSProperties}
          className="reader-range h-12 min-w-0 flex-1 cursor-pointer"
        />
        <button
          type="button"
          className={sideButton}
          aria-label={t("reader.nextChapter")}
          disabled={!session.chapterNav.canNext}
          onClick={session.handleNextChapter}
        >
          <SkipForward aria-hidden />
        </button>
      </div>
    </div>
  );
}

interface MobileReaderPageProps {
  session: ReaderSession;
  chromeVisible: boolean;
  onToggleChrome: () => void;
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  sheetTab: AssistantSheetTab;
  onSheetTabChange: (tab: AssistantSheetTab) => void;
  panel: ReaderPanel | null;
  onPanelChange: (panel: ReaderPanel | null) => void;
  onBack: () => void;
  onOpenTypography: () => void;
  onNotice?: (notice: { message: string; tone?: "info" | "error" }) => void;
}

/**
 * The phone's Reader: the Book edge to edge with a running head and foot,
 * tap zones and swipes to turn pages, and a middle tap for the toolbars: an
 * app bar on top, progress and the reader's tools at the bottom (contents,
 * notes, assistant, day/night, reading settings, which open in the toolbar
 * itself). The assistant is a bottom
 * sheet; contents and notes share a drawer from the left; search turns the
 * app bar into its field over a page of results.
 */
export function MobileReaderPage({
  session,
  chromeVisible,
  onToggleChrome,
  snap,
  onSnapChange,
  sheetTab,
  onSheetTabChange,
  panel,
  onPanelChange,
  onBack,
  onOpenTypography,
  onNotice,
}: MobileReaderPageProps) {
  const { t } = useT();
  const { readerRef, fileData, currentBook, progress, toc, annotations, bookSearch } = session;
  const chatRef = useRef<AssistantSheetHandle>(null);
  const pendingCaptureRef = useRef<SelectionCapture | null>(null);
  const pendingQuoteRef = useRef<{ href: string; quote: string; block?: GuideBlockTarget } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searching = panel === "search";
  const quickSettingsOpen = panel === "settings" && chromeVisible;
  // The drawer keeps its tab while it slides out after closing.
  const drawerPanel = panel === "toc" || panel === "annotations" ? panel : null;
  const lastDrawerPanelRef = useRef<DrawerPanel>("toc");
  if (drawerPanel) lastDrawerPanelRef.current = drawerPanel;
  const drawerTab = drawerPanel ?? lastDrawerPanelRef.current;
  const [footerSettings] = useReaderFooter();
  // The assistant's peek bar rides above the bottom toolbar while it shows.
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  useLayoutEffect(() => {
    const bar = bottomBarRef.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => setBottomBarHeight(bar.offsetHeight));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  // "Ask" on a selection: open the sheet with the passage attached.
  const handleSelectionCapture = useCallback(
    (capture: SelectionCapture) => {
      if (snap === "collapsed") {
        pendingCaptureRef.current = capture;
        // The page shrinks to make room: keep the asked passage on it.
        readerRef.current?.anchorToSelection();
        onSnapChange("half");
        return;
      }
      chatRef.current?.fillInput(capture.text, capture.chapterHref);
    },
    [onSnapChange, readerRef, snap],
  );

  const [openGuideCard, setOpenGuideCard] = useState<{ stepIndex: number; passage?: string } | null>(null);
  const {
    tocProgress: guideProgress,
    bookToc: guideBookToc,
    pageMarks: guideMarks,
    cards: guideCards,
    hasGuide: guided,
  } = useGuideDocument(fileData?.bookId ?? "", toc);
  const handleGuideTo = useCallback(
    (selection: GuideSelection) => {
      onSheetTabChange("guide");
      if (snap === "collapsed") {
        readerRef.current?.anchorToSelection();
        onSnapChange("half");
      }
      chatRef.current?.guideTo(selection);
    },
    [onSheetTabChange, onSnapChange, readerRef, snap],
  );

  const handleGuideChapter = useCallback(
    (href: string) => {
      onPanelChange(null);
      onSheetTabChange("guide");
      if (snap === "collapsed") onSnapChange("half");
      chatRef.current?.guideChapter(href);
    },
    [onPanelChange, onSheetTabChange, onSnapChange, snap],
  );

  const handleSaveGuideStepNote = useCallback(
    (step: GuideStepNode) => {
      const cfi = readerRef.current?.getLocation()?.cfi ?? currentBook?.lastCfi;
      if (!cfi) {
        onNotice?.({
          tone: "error",
          message: t("guide.stepSaveNoteFailed", { message: "No reading location available" }),
        });
        return;
      }
      session.handleAddHighlight({
        cfi,
        ...buildGuideStepNote(step),
      });
      onNotice?.({ message: t("guide.stepSavedNote") });
    },
    [currentBook?.lastCfi, onNotice, readerRef, session, t],
  );

  const handleCopyGuideMarkdown = useCallback(
    async (doc: GuideDocument) => {
      try {
        const contents = formatGuideExportMarkdown(doc, {
          bookTitle: session.bookTitle || currentBook?.title || "Litera",
          includeSideQuestions: true,
        });
        await copyTextToClipboard(contents);
        onNotice?.({ message: t("guide.navCopySuccess") });
      } catch (error) {
        onNotice?.({
          tone: "error",
          message: t("guide.navCopyFailed", { message: invokeErrorMessage(error) }),
        });
      }
    },
    [currentBook?.title, onNotice, session.bookTitle, t],
  );

  const handleCopyArchivedGuide = useCallback(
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
        const baseTitle = session.bookTitle || currentBook?.title || "Litera";
        const exportTitle = archived.title.trim()
          ? `${baseTitle} - ${archived.title.trim()}`
          : baseTitle;
        const contents = formatGuideExportMarkdown(doc, {
          bookTitle: exportTitle,
          includeSideQuestions: true,
        });
        await copyTextToClipboard(contents);
        onNotice?.({ message: t("guide.navCopySuccess") });
      } catch (error) {
        onNotice?.({
          tone: "error",
          message: t("guide.navCopyFailed", { message: invokeErrorMessage(error) }),
        });
      }
    },
    [currentBook?.title, fileData?.bookId, onNotice, session.bookTitle, t],
  );

  useLayoutEffect(() => {
    if (snap === "collapsed") return;
    const pending = pendingCaptureRef.current;
    if (!pending) return;
    pendingCaptureRef.current = null;
    chatRef.current?.fillInput(pending.text, pending.chapterHref);
  }, [snap]);

  // A Citation's "Open in Book": a full-screen sheet steps down to half so
  // the passage shows above it.
  const handleOpenQuote = useCallback(
    (location: QuoteLocation, quote: string, block?: GuideBlockTarget) => {
      if (!location.href) return;
      const href = quoteTargetHref(toc, location.href);
      if (snap === "full") {
        pendingQuoteRef.current = { href, quote, block };
        onSnapChange("half");
        return;
      }
      void readerRef.current?.goToQuote(href, quote, block);
    },
    [onSnapChange, readerRef, snap, toc],
  );

  useEffect(() => {
    if (snap === "full") return;
    const pending = pendingQuoteRef.current;
    if (!pending) return;
    pendingQuoteRef.current = null;
    const frame = requestAnimationFrame(() => {
      void readerRef.current?.goToQuote(pending.href, pending.quote, pending.block);
    });
    return () => cancelAnimationFrame(frame);
  }, [readerRef, snap]);

  useEffect(() => {
    if (searching) searchInputRef.current?.focus();
  }, [searching]);

  const jumpAndClose = async (cfi: string, fraction?: number) => {
    await session.jumpToCfi(cfi, fraction);
    onPanelChange(null);
  };

  const bookTitle = session.bookTitle;
  const drawerTabs: { value: DrawerPanel; label: string }[] = [
    { value: "toc", label: t("mobile.toc") },
    { value: "annotations", label: t("mobile.annotations") },
  ];
  const dark = session.resolvedTheme === "dark";
  const paginated = session.readerFlow === "paginated";
  // With the assistant up, the Book lays itself out in the half above it
  // rather than running on under the sheet, and below the top bar while it
  // shows: that half is all the page there is. Only the settled snap counts:
  // a drag moves the sheet over the page, and the keyboard pushes the sheet
  // up without touching the page.
  const assistantOpen = snap !== "collapsed";
  const reserveFooter = !paginated && footerSettings.enabled &&
    READER_FOOTER_POSITIONS.some((position) => footerSettings[position] !== "none");

  return (
    <div className="relative h-full min-h-0 overflow-hidden bg-page" data-testid="mobile-reader">
      {/* The cutout stays when the bars hide, so the page keeps clear of it
          and doesn't reflow as the toolbars come and go. */}
      <div
        className="absolute inset-x-0 top-[var(--android-cutout-top,0px)] bottom-[var(--android-cutout-bottom,0px)]"
        style={{
          paddingBottom: reserveFooter ? "3rem" : undefined,
          top: assistantOpen && chromeVisible ? APP_BAR_HEIGHT : undefined,
          bottom: assistantOpen ? "50%" : undefined,
        }}
      >
        {fileData && (
          <ReaderView
            ref={readerRef}
            fileData={fileData}
            onRelocate={session.handleRelocate}
            onReaderActivity={session.readingTracker.activity}
            onSelectionCapture={handleSelectionCapture}
            onGuideTo={guided ? handleGuideTo : undefined}
            guideMarks={guideMarks}
            onViewGuideCard={guideCards.length > 0 ? ({ stepIndex, passage }) => setOpenGuideCard({ stepIndex, passage }) : undefined}
            onHighlight={session.handleAddHighlight}
            onUpdateHighlight={session.handleUpdateHighlight}
            onDeleteHighlight={session.handleDeleteHighlight}
            highlights={annotations.highlights}
            initialFraction={currentBook?.lastFraction}
            initialCfi={currentBook?.lastCfi}
            onBookReady={session.handleBookReady}
            onHistoryChange={session.setReaderHistory}
            keysDisabled={snap === "full" || searching}
            stylesCss={session.stylesCss}
            columnCount={session.styleState.columnCount}
            flow={session.readerFlow}
            onMiddleTap={() => {
              // Hiding the toolbars puts the "Aa" settings away with them.
              if (panel === "settings") onPanelChange(null);
              onToggleChrome();
            }}
          />
        )}
        {/* The running head stays in the paginated top margin. */}
        {fileData && paginated && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 flex h-12 items-center px-6 text-2xs text-muted-foreground/80"
          >
            <span className="truncate">{session.chapterLabel}</span>
          </div>
        )}
        {fileData && (
          <ReaderFooter
            chapterLabel={session.chapterLabel}
            fraction={progress.fraction}
            ticks={session.chapterTicks}
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-12 px-6 text-2xs text-muted-foreground/80 transition-opacity motion-reduce:transition-none",
              // The floating toolbar says the same and leaves the footer showing below it.
              chromeVisible && "opacity-0",
            )}
          />
        )}
        {session.kosync.prompt && (
          <KosyncPrompt
            prompt={session.kosync.prompt}
            onJump={session.kosync.accept}
            onStay={session.kosync.dismiss}
          />
        )}
        {session.readingStatus.finishPromptOpen && (
          <FinishBookPrompt
            onMarkFinished={() => void session.readingStatus.markFinished()}
            onDismiss={session.readingStatus.dismissFinishPrompt}
          />
        )}
      </div>

      {/* The toolbars stay mounted and slide off the edges; hidden, they're
          inert so neither touch nor a screen reader finds them. */}
      <>
          <div
            role="toolbar"
            aria-label={bookTitle}
            aria-hidden={!chromeVisible}
            inert={!chromeVisible}
            data-shown={chromeVisible}
            className={cn(
              // No shadow: the bar takes the page's tone and fades into it below.
              "m-slide absolute inset-x-0 top-0 z-20 bg-page",
              "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-4 after:bg-linear-to-b after:from-page after:to-transparent",
              !chromeVisible && "invisible -translate-y-full",
            )}
          >
            <MobileAppBar
              className="bg-transparent"
              navigation={
                <AppBarIconButton label={t("reader.backToLibrary")} onClick={onBack}>
                  <ArrowLeft />
                </AppBarIconButton>
              }
              title={<span className="text-base font-medium" title={bookTitle}>{shortBookTitle(bookTitle)}</span>}
              actions={
                <>
                  <AppBarIconButton label={t("search.title")} onClick={() => onPanelChange("search")}>
                    <Search />
                  </AppBarIconButton>
                  <AppBarIconButton label={t("annotations.addBookmark")} onClick={session.handleAddBookmark}>
                    <BookmarkPlus />
                  </AppBarIconButton>
                </>
              }
            />
          </div>
          <div
            ref={bottomBarRef}
            role="toolbar"
            aria-label={t("reader.progress")}
            aria-hidden={!chromeVisible}
            inert={!chromeVisible}
            data-shown={chromeVisible}
            className={cn(
              // An island floating over the page, clear of the gesture bar.
              "m-slide absolute inset-x-3 bottom-[calc(var(--safe-bottom)+0.75rem)] z-20 overflow-hidden rounded-3xl bg-page/90 shadow-float backdrop-blur-xl",
              !chromeVisible && "invisible translate-y-[calc(100%+var(--safe-bottom)+0.75rem)]",
            )}
          >
            {/* The "Aa" settings stand in for the progress row, over the tabs. */}
            {quickSettingsOpen ? (
              <ReaderQuickSettings
                styleState={session.styleState}
                onTypographyChange={session.handleTypographyChange}
                flow={session.readerFlow}
                onFlowChange={session.setReaderFlow}
                onMoreSettings={() => {
                  onPanelChange(null);
                  onOpenTypography();
                }}
              />
            ) : (
              <MobileProgressRow session={session} />
            )}
            <nav className="grid grid-cols-5 px-1 pb-1">
              <ToolbarTab icon={List} label={t("mobile.toc")} onClick={() => onPanelChange("toc")} />
              <ToolbarTab
                icon={NotebookPen}
                label={t("mobile.annotations")}
                onClick={() => onPanelChange("annotations")}
              />
              <ToolbarTab
                icon={Sparkles}
                label={t("mobile.assistant")}
                pressed={snap !== "collapsed"}
                onClick={() => onSnapChange(snap === "collapsed" ? "half" : "collapsed")}
              />
              <ToolbarTab
                icon={dark ? Sun : Moon}
                label={dark ? t("mobile.day") : t("mobile.night")}
                onClick={() => session.setGlobalTheme(dark ? "light" : "dark")}
              />
              <ToolbarTab
                icon={Type}
                label={t("mobile.readingSettings")}
                pressed={quickSettingsOpen}
                onClick={() => onPanelChange(quickSettingsOpen ? null : "settings")}
              />
            </nav>
          </div>
      </>

      {fileData && (
        <AssistantSheet
          ref={chatRef}
          snap={snap}
          onSnapChange={onSnapChange}
          tab={sheetTab}
          onTabChange={onSheetTabChange}
          bookId={fileData.bookId}
          currentChapterHref={progress.chapterHref}
          toc={toc}
          bookToc={guideBookToc}
          guideProgress={guideProgress}
          onOpenQuote={handleOpenQuote}
          onSaveGuideStepNote={handleSaveGuideStepNote}
          onCopyGuideMarkdown={(doc) => void handleCopyGuideMarkdown(doc)}
          onCopyArchivedGuide={(archived) => void handleCopyArchivedGuide(archived)}
          peekOffset={chromeVisible ? `calc(${bottomBarHeight}px + var(--safe-bottom) + 0.75rem)` : undefined}
        />
      )}

      {openGuideCard && guideCards[openGuideCard.stepIndex] && (
        <PageGuideCard
          card={guideCards[openGuideCard.stepIndex]}
          passage={openGuideCard.passage}
          onClose={() => setOpenGuideCard(null)}
          onOpenInGuide={(messageIndex) => {
            onSheetTabChange("guide");
            if (snap === "collapsed") {
              onSnapChange("half");
              requestAnimationFrame(() => chatRef.current?.scrollToMessage(messageIndex));
            } else {
              chatRef.current?.scrollToMessage(messageIndex);
            }
          }}
          onAskPassage={(passage) => {
            handleSelectionCapture({ text: passage, chapterHref: progress.chapterHref });
          }}
        />
      )}

      {searching && (
        <div className="absolute inset-0 z-30 flex flex-col bg-background m-enter-fade">
          <MobileAppBar>
            <AppBarIconButton label={t("mobile.closeSearch")} onClick={() => onPanelChange(null)}>
              <ArrowLeft />
            </AppBarIconButton>
            <input
              ref={searchInputRef}
              type="search"
              enterKeyHint="search"
              placeholder={t("search.placeholder")}
              aria-label={t("search.label")}
              value={bookSearch.query}
              onChange={(event) => bookSearch.setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                // Search now rather than after the pause, and put the keyboard away.
                event.preventDefault();
                if (bookSearch.status === "idle") bookSearch.submit(1);
                event.currentTarget.blur();
              }}
              className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            />
            {bookSearch.query && (
              <AppBarIconButton
                label={t("search.clear")}
                onClick={() => {
                  bookSearch.reset();
                  searchInputRef.current?.focus();
                }}
              >
                <X />
              </AppBarIconButton>
            )}
          </MobileAppBar>
          <div className="min-h-0 flex-1 pt-2 pb-[var(--safe-bottom)]">
            <BookSearchPanel
              showField={false}
              query={bookSearch.query}
              onQueryChange={bookSearch.setQuery}
              onSubmit={bookSearch.submit}
              onStep={bookSearch.step}
              onSelect={(hit) => {
                bookSearch.select(hit);
                onPanelChange(null);
              }}
              onClear={bookSearch.reset}
              results={bookSearch.results}
              status={bookSearch.status}
              activeCfi={bookSearch.activeCfi}
              focusToken={0}
            />
          </div>
        </div>
      )}

      <MobileDrawer
        open={drawerPanel !== null}
        onOpenChange={(open) => {
          if (!open) onPanelChange(null);
        }}
        title={drawerTab === "toc" ? t("mobile.toc") : t("mobile.annotations")}
        header={
          <div className="flex shrink-0 items-center gap-1 px-3 pb-2">
            <div role="tablist" className="flex min-w-0 flex-1 gap-1">
              {drawerTabs.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === tab.value}
                  onClick={() => onPanelChange(tab.value)}
                  className={cn(
                    "h-10 min-w-0 truncate rounded-full px-4 text-[0.9375rem] transition-colors active:bg-foreground/5 motion-reduce:transition-none",
                    drawerTab === tab.value ? "bg-primary/10 font-medium text-primary" : "text-foreground/80",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {drawerTab === "toc" && (
              <TocSidebarActions
                onExpandAll={session.handleTocExpandAll}
                onCollapseAll={session.handleTocCollapseAll}
              />
            )}
          </div>
        }
      >
        {drawerTab === "toc" ? (
          <TocSidebar
            toc={toc}
            currentHref={progress.chapterHref}
            expanded={session.tocExpanded}
            onToggle={session.handleTocToggle}
            onGoTo={(href) => {
              session.goToChapterHref(href);
              onPanelChange(null);
            }}
            guideProgress={guideProgress}
            onGuideChapter={guided ? handleGuideChapter : undefined}
          />
        ) : (
          <AnnotationsSidebar
            bookmarks={annotations.bookmarks}
            highlights={annotations.highlights}
            onAddBookmark={session.handleAddBookmark}
            onJumpBookmark={(bookmark) => void jumpAndClose(bookmark.cfi, bookmark.fraction)}
            onDeleteBookmark={session.handleDeleteBookmark}
            onJumpHighlight={(highlight) => void jumpAndClose(highlight.cfi)}
            onDeleteHighlight={session.handleDeleteHighlight}
          />
        )}
      </MobileDrawer>
    </div>
  );
}
