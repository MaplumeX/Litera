import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const BOTTOM_THRESHOLD = 48;
const JUMP_ALIGN_TOLERANCE = 2;
const JUMP_FALLBACK_MS = 700;
const MAX_SETTLE_FRAMES = 16;
const REQUIRED_STABLE_FRAMES = 2;
const SMOOTH_JUMP_MAX_VIEWPORTS = 1.5;

function computeTargetScrollTop(container: HTMLElement, target: HTMLElement): number {
  const scrollMarginTop = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const rawTop = container.scrollTop + (targetRect.top - containerRect.top) - scrollMarginTop;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  return Math.max(0, Math.min(maxScrollTop, rawTop));
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function canSmoothScroll(container: HTMLElement): boolean {
  return typeof container.scrollTo === "function" && !prefersReducedMotion();
}

interface ActiveJump {
  index: number;
  phase: "scrolling" | "settling";
  stableFrames: number;
  frames: number;
}

interface UseTranscriptScrollOptions {
  bookId: string;
  sessionId: string | null;
  isStreaming: boolean;
  /** Pin to the bottom on streaming deltas when already attached. Defaults to true. */
  autoFollowStreaming?: boolean;
  /** Value that changes when the transcript updates (triggers bottom follow while streaming). */
  contentKey: unknown;
  /** Item indices tracked by the outline rail. */
  trackedIndices: readonly number[];
}

/**
 * Shared scroll-follow and outline-rail tracking for `ChatWorkspace` and `GuideWorkspace`.
 */
export function useTranscriptScroll({
  bookId,
  sessionId,
  isStreaming,
  autoFollowStreaming = true,
  contentKey,
  trackedIndices,
}: UseTranscriptScrollOptions) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<number, HTMLDivElement>());
  const stickToBottomRef = useRef(true);
  const followingBottomRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const isStreamingRef = useRef(isStreaming);
  isStreamingRef.current = isStreaming;
  const autoFollowStreamingRef = useRef(autoFollowStreaming);
  autoFollowStreamingRef.current = autoFollowStreaming;
  const activeJumpRef = useRef<ActiveJump | null>(null);
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleRafRef = useRef<number | null>(null);
  const bottomSettleRafRef = useRef<number | null>(null);
  const trackedSetRef = useRef<Set<number>>(new Set());
  trackedSetRef.current = new Set(trackedIndices);

  const clearJumpTimers = useCallback(() => {
    if (jumpTimerRef.current !== null) {
      clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = null;
    }
    if (settleRafRef.current !== null) {
      cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = null;
    }
  }, []);

  const clearBottomSettle = useCallback(() => {
    if (bottomSettleRafRef.current !== null) {
      cancelAnimationFrame(bottomSettleRafRef.current);
      bottomSettleRafRef.current = null;
    }
  }, []);

  const cancelActiveJump = useCallback(() => {
    activeJumpRef.current = null;
    clearJumpTimers();
  }, [clearJumpTimers]);

  const pinToBottom = useCallback((container: HTMLDivElement) => {
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTop = maxScrollTop;
    lastScrollTopRef.current = container.scrollTop;
  }, []);

  const updateActiveItem = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || itemRefs.current.size === 0) {
      setActiveIndex(null);
      return;
    }
    const readingTop = container.getBoundingClientRect().top + 24;
    let current: number | null = null;
    const tracked = [...itemRefs.current.entries()]
      .filter(([index]) => trackedSetRef.current.has(index))
      .sort(([left], [right]) => left - right);
    for (const [index, element] of tracked) {
      if (element.getBoundingClientRect().top <= readingTop) current = index;
      else {
        if (current === null) current = index;
        break;
      }
    }
    setActiveIndex(current);
  }, []);

  const settleBottom = useCallback(
    (remainingFrames = 3) => {
      clearBottomSettle();
      const container = scrollContainerRef.current;
      if (!container || !stickToBottomRef.current || activeJumpRef.current !== null) return;
      const prevHeight = container.scrollHeight;
      pinToBottom(container);
      if (remainingFrames <= 0) return;
      bottomSettleRafRef.current = requestAnimationFrame(() => {
        bottomSettleRafRef.current = null;
        const current = scrollContainerRef.current;
        if (!current || !stickToBottomRef.current || activeJumpRef.current !== null) return;
        const distance = current.scrollHeight - current.scrollTop - current.clientHeight;
        if (distance > JUMP_ALIGN_TOLERANCE || current.scrollHeight !== prevHeight) {
          pinToBottom(current);
          settleBottom(remainingFrames - 1);
        }
      });
    },
    [clearBottomSettle, pinToBottom],
  );

  const scrollToBottom = useCallback(
    (smooth = true) => {
      cancelActiveJump();
      clearBottomSettle();
      stickToBottomRef.current = true;
      const container = scrollContainerRef.current;
      if (!container) return;
      const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
      const distance = maxScrollTop - container.scrollTop;
      if (smooth && distance > BOTTOM_THRESHOLD && canSmoothScroll(container)) {
        followingBottomRef.current = true;
        container.scrollTo({ top: maxScrollTop, behavior: "smooth" });
      } else {
        followingBottomRef.current = false;
        settleBottom(3);
      }
    },
    [cancelActiveJump, clearBottomSettle, settleBottom],
  );

  const finishActiveJump = useCallback(() => {
    const jump = activeJumpRef.current;
    activeJumpRef.current = null;
    clearJumpTimers();
    const container = scrollContainerRef.current;
    if (!container) return;
    lastScrollTopRef.current = container.scrollTop;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    stickToBottomRef.current = distanceFromBottom < BOTTOM_THRESHOLD;

    if (jump) {
      const target = itemRefs.current.get(jump.index);
      if (target && distanceFromBottom <= JUMP_ALIGN_TOLERANCE) {
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        if (targetRect.top >= containerRect.top && targetRect.top <= containerRect.bottom) {
          setActiveIndex(jump.index);
          if (stickToBottomRef.current && isStreamingRef.current && autoFollowStreamingRef.current) {
            pinToBottom(container);
          }
          return;
        }
      }
    }

    updateActiveItem();
    if (stickToBottomRef.current && isStreamingRef.current && autoFollowStreamingRef.current) {
      pinToBottom(container);
    }
  }, [clearJumpTimers, pinToBottom, updateActiveItem]);

  const runJumpSettleStep = useCallback(() => {
    settleRafRef.current = null;
    const jump = activeJumpRef.current;
    const container = scrollContainerRef.current;
    if (!jump || !container) return;
    const target = itemRefs.current.get(jump.index);
    if (!target) {
      finishActiveJump();
      return;
    }

    const desiredTop = computeTargetScrollTop(container, target);
    const error = Math.abs(desiredTop - container.scrollTop);
    jump.frames += 1;

    if (error > JUMP_ALIGN_TOLERANCE) {
      container.scrollTop = desiredTop;
      lastScrollTopRef.current = container.scrollTop;
      jump.stableFrames = 0;
    } else {
      jump.stableFrames += 1;
    }

    if (jump.stableFrames >= REQUIRED_STABLE_FRAMES || jump.frames >= MAX_SETTLE_FRAMES) {
      finishActiveJump();
      return;
    }

    settleRafRef.current = requestAnimationFrame(runJumpSettleStep);
  }, [finishActiveJump]);

  const startJumpSettle = useCallback(() => {
    const jump = activeJumpRef.current;
    if (!jump || jump.phase === "settling") return;
    clearJumpTimers();
    jump.phase = "settling";
    jump.stableFrames = 0;
    jump.frames = 0;
    settleRafRef.current = requestAnimationFrame(runJumpSettleStep);
  }, [clearJumpTimers, runJumpSettleStep]);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const scrollTop = container.scrollTop;
    const prevScrollTop = lastScrollTopRef.current;
    lastScrollTopRef.current = scrollTop;
    const distanceFromBottom =
      container.scrollHeight - scrollTop - container.clientHeight;

    if (activeJumpRef.current !== null) {
      stickToBottomRef.current = false;
      return;
    }

    if (followingBottomRef.current) {
      if (scrollTop < prevScrollTop - 1 && distanceFromBottom >= BOTTOM_THRESHOLD) {
        followingBottomRef.current = false;
        stickToBottomRef.current = false;
      } else if (distanceFromBottom < BOTTOM_THRESHOLD) {
        followingBottomRef.current = false;
        stickToBottomRef.current = true;
      }
      updateActiveItem();
      return;
    }

    if (distanceFromBottom < BOTTOM_THRESHOLD) {
      stickToBottomRef.current = true;
    } else if (scrollTop < prevScrollTop - 1 || !isStreamingRef.current) {
      stickToBottomRef.current = false;
    }
    updateActiveItem();
  }, [updateActiveItem]);

  const finishJump = useCallback(() => {
    const container = scrollContainerRef.current;
    if (followingBottomRef.current && container) {
      followingBottomRef.current = false;
      lastScrollTopRef.current = container.scrollTop;
      const distanceFromBottom =
        container.scrollHeight - container.scrollTop - container.clientHeight;
      stickToBottomRef.current = distanceFromBottom < BOTTOM_THRESHOLD;
      if (stickToBottomRef.current && isStreamingRef.current && autoFollowStreamingRef.current) {
        pinToBottom(container);
      }
      return;
    }
    if (activeJumpRef.current?.phase === "scrolling") {
      startJumpSettle();
    }
  }, [pinToBottom, startJumpSettle]);

  const scrollToItem = useCallback(
    (index: number) => {
      const container = scrollContainerRef.current;
      const target = itemRefs.current.get(index);
      if (!container || !target) return;
      cancelActiveJump();
      clearBottomSettle();
      followingBottomRef.current = false;
      stickToBottomRef.current = false;
      setActiveIndex(index);

      const desiredTop = computeTargetScrollTop(container, target);
      const distance = Math.abs(desiredTop - container.scrollTop);
      const useSmooth =
        canSmoothScroll(container) &&
        container.clientHeight > 0 &&
        distance > JUMP_ALIGN_TOLERANCE &&
        distance <= container.clientHeight * SMOOTH_JUMP_MAX_VIEWPORTS;

      if (useSmooth) {
        activeJumpRef.current = { index, phase: "scrolling", stableFrames: 0, frames: 0 };
        jumpTimerRef.current = setTimeout(startJumpSettle, JUMP_FALLBACK_MS);
        container.scrollTo({ top: desiredTop, behavior: "smooth" });
      } else {
        activeJumpRef.current = { index, phase: "settling", stableFrames: 0, frames: 0 };
        container.scrollTop = desiredTop;
        lastScrollTopRef.current = container.scrollTop;
        settleRafRef.current = requestAnimationFrame(runJumpSettleStep);
      }
    },
    [cancelActiveJump, clearBottomSettle, runJumpSettleStep, startJumpSettle],
  );

  const registerItem = useCallback((index: number, element: HTMLDivElement | null) => {
    if (element) itemRefs.current.set(index, element);
    else itemRefs.current.delete(index);
  }, []);

  // Cancel programmatic jumps or settles as soon as the user interacts with the scroller.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const cancelProgrammaticScroll = () => {
      if (activeJumpRef.current !== null) cancelActiveJump();
      if (bottomSettleRafRef.current !== null) clearBottomSettle();
      followingBottomRef.current = false;
    };
    container.addEventListener("wheel", cancelProgrammaticScroll, { passive: true });
    container.addEventListener("touchstart", cancelProgrammaticScroll, { passive: true });
    container.addEventListener("pointerdown", cancelProgrammaticScroll, { passive: true });
    return () => {
      container.removeEventListener("wheel", cancelProgrammaticScroll);
      container.removeEventListener("touchstart", cancelProgrammaticScroll);
      container.removeEventListener("pointerdown", cancelProgrammaticScroll);
    };
  }, [cancelActiveJump, clearBottomSettle]);

  useEffect(
    () => () => {
      clearJumpTimers();
      clearBottomSettle();
    },
    [clearBottomSettle, clearJumpTimers],
  );

  const isItemVisible = useCallback((index: number): boolean => {
    const container = scrollContainerRef.current;
    const target = itemRefs.current.get(index);
    if (!container || !target) return false;
    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    if (cRect.height <= 0 || tRect.height <= 0) return false;
    return tRect.top < cRect.bottom - 24 && tRect.bottom > cRect.top + 24;
  }, []);

  const isNearBottom = useCallback((): boolean => {
    const container = scrollContainerRef.current;
    if (!container || container.clientHeight <= 0) return false;
    return container.scrollHeight - container.scrollTop - container.clientHeight < BOTTOM_THRESHOLD;
  }, []);

  // Pin to the bottom before paint while streaming so incoming thinking/text
  // never lags behind a smooth-scroll animation or triggers false detach.
  useLayoutEffect(() => {
    if (!autoFollowStreaming || !isStreaming || !stickToBottomRef.current || activeJumpRef.current !== null) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    followingBottomRef.current = false;
    pinToBottom(container);
  }, [autoFollowStreaming, contentKey, isStreaming, pinToBottom]);

  useEffect(() => {
    cancelActiveJump();
    clearBottomSettle();
    followingBottomRef.current = false;
    setActiveIndex(null);
  }, [bookId, cancelActiveJump, clearBottomSettle]);

  useLayoutEffect(() => {
    cancelActiveJump();
    clearBottomSettle();
    followingBottomRef.current = false;
    setActiveIndex(null);
    scrollToBottom(false);
  }, [cancelActiveJump, clearBottomSettle, sessionId, scrollToBottom]);

  return {
    scrollContainerRef,
    endRef,
    activeIndex,
    registerItem,
    handleScroll,
    finishJump,
    scrollToBottom,
    scrollToItem,
    isItemVisible,
    isNearBottom,
  };
}
