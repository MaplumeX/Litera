// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTranscriptScroll } from "./use-transcript-scroll";

interface HarnessProps {
  bookId?: string;
  sessionId?: string | null;
  isStreaming?: boolean;
  autoFollowStreaming?: boolean;
  contentKey?: unknown;
  itemCount?: number;
}

let latestApi: ReturnType<typeof useTranscriptScroll>;

function ScrollHarness({
  bookId = "book-1",
  sessionId = "session-1",
  isStreaming = false,
  autoFollowStreaming = true,
  contentKey = 0,
  itemCount = 6,
}: HarnessProps) {
  const trackedIndices = Array.from({ length: itemCount }, (_, i) => i);
  const api = useTranscriptScroll({
    bookId,
    sessionId,
    isStreaming,
    autoFollowStreaming,
    contentKey,
    trackedIndices,
  });
  latestApi = api;

  return (
    <div
      ref={api.scrollContainerRef}
      data-testid="scroller"
      data-active-index={api.activeIndex ?? ""}
      onScroll={api.handleScroll}
      onScrollEnd={api.finishJump}
    >
      {trackedIndices.map((index) => (
        <div
          key={index}
          data-testid={`item-${index}`}
          style={{ scrollMarginTop: "12px" }}
          ref={(el) => api.registerItem(index, el)}
        >
          Item {index}
        </div>
      ))}
      <div ref={api.endRef} />
    </div>
  );
}

function makeRect(top: number, height = 60): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 300,
    bottom: top + height,
    width: 300,
    height,
    toJSON: () => ({}),
  };
}

function mockScrollMetrics(
  container: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number; scrollTop?: number },
) {
  let scrollTop = metrics.scrollTop ?? 0;
  let scrollHeight = metrics.scrollHeight;
  let clientHeight = metrics.clientHeight;
  Object.defineProperties(container, {
    scrollHeight: {
      configurable: true,
      get: () => scrollHeight,
      set: (value: number) => {
        scrollHeight = value;
      },
    },
    clientHeight: {
      configurable: true,
      get: () => clientHeight,
      set: (value: number) => {
        clientHeight = value;
      },
    },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        const max = Math.max(0, scrollHeight - clientHeight);
        scrollTop = Math.max(0, Math.min(max, value));
      },
    },
  });
  return {
    setScrollHeight(next: number) {
      scrollHeight = next;
    },
    setScrollTop(next: number) {
      scrollTop = next;
    },
  };
}

let rafQueue: FrameRequestCallback[] = [];
let nextRafId = 1;

function flushRafFrame() {
  const pending = rafQueue;
  rafQueue = [];
  for (const cb of pending) cb(performance.now());
}

beforeEach(() => {
  rafQueue = [];
  nextRafId = 1;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return nextRafId++;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useTranscriptScroll", () => {
  it("pins synchronously to the bottom while streaming without detaching on large height growth", () => {
    const view = render(<ScrollHarness isStreaming={false} contentKey={0} />);
    const container = view.getByTestId("scroller");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 1200,
      clientHeight: 400,
      scrollTop: 800,
    });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    // Agent starts thinking: scrollHeight jumps by +120px (> 48px threshold).
    metrics.setScrollHeight(1320);
    view.rerender(<ScrollHarness isStreaming contentKey={1} />);
    expect(container.scrollTop).toBe(920);
    expect(scrollIntoView).not.toHaveBeenCalled();

    // Even if a scroll event fires right after height growth without scrollTop decreasing,
    // bottom-follow stays attached and continues pinning on output deltas.
    metrics.setScrollHeight(1460);
    fireEvent.scroll(container);
    view.rerender(<ScrollHarness isStreaming contentKey={2} />);
    expect(container.scrollTop).toBe(1060);
  });

  it("detaches when the user scrolls up during streaming and re-attaches at the bottom", () => {
    const view = render(<ScrollHarness isStreaming contentKey={0} />);
    const container = view.getByTestId("scroller");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 1200,
      clientHeight: 400,
      scrollTop: 800,
    });

    // Establish baseline at bottom.
    view.rerender(<ScrollHarness isStreaming contentKey={1} />);
    expect(container.scrollTop).toBe(800);

    // User scrolls up away from the bottom.
    metrics.setScrollTop(500);
    fireEvent.scroll(container);

    // Subsequent streaming chunks do not pull the user back down.
    metrics.setScrollHeight(1500);
    view.rerender(<ScrollHarness isStreaming contentKey={2} />);
    expect(container.scrollTop).toBe(500);

    // Scrolling back near the bottom resumes following.
    metrics.setScrollTop(1080);
    fireEvent.scroll(container);
    metrics.setScrollHeight(1650);
    view.rerender(<ScrollHarness isStreaming contentKey={3} />);
    expect(container.scrollTop).toBe(1250);
  });

  it("converges accurately on a distant TOC target when offscreen items expand during jump", () => {
    const view = render(<ScrollHarness itemCount={20} />);
    const container = view.getByTestId("scroller");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 5000,
      clientHeight: 500,
      scrollTop: 4500,
    });

    // Dynamic target top in document coordinates: starts with 160px placeholders above it,
    // then shifts down as messages above materialize on frames 1 and 2.
    let targetDocTop = 500;
    vi.spyOn(container, "getBoundingClientRect").mockImplementation(() => makeRect(100, 500));
    for (let i = 0; i < 20; i += 1) {
      const item = view.getByTestId(`item-${i}`);
      vi.spyOn(item, "getBoundingClientRect").mockImplementation(() => {
        const docTop = i === 3 ? targetDocTop : targetDocTop + (i - 3) * 160;
        return makeRect(100 + docTop - container.scrollTop, 60);
      });
    }

    act(() => {
      latestApi.scrollToItem(3);
    });
    // Distant jump (> 1.5 viewports) jumps directly to initial estimate minus scroll-mt (12px).
    expect(container.scrollTop).toBe(488);
    expect(container.dataset.activeIndex).toBe("3");

    // Frame 1: message 2 above target expands from 160px to 1200px (+1040px).
    targetDocTop = 1540;
    metrics.setScrollHeight(6040);
    act(() => {
      flushRafFrame();
    });
    expect(container.scrollTop).toBe(1528);

    // Frame 2: message 1 above enters proximity margin and expands (+400px).
    targetDocTop = 1940;
    metrics.setScrollHeight(6440);
    act(() => {
      flushRafFrame();
    });
    expect(container.scrollTop).toBe(1928);

    // Frames 3 & 4: layout is now stable -> settles at exact position.
    act(() => {
      flushRafFrame();
      flushRafFrame();
    });
    expect(container.scrollTop).toBe(1928);
    expect(container.dataset.activeIndex).toBe("3");
  });

  it("smooth-scrolls short TOC jumps and corrects drift after scrollend", () => {
    const view = render(<ScrollHarness itemCount={6} />);
    const container = view.getByTestId("scroller");
    const target = view.getByTestId("item-1");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 2000,
      clientHeight: 500,
      scrollTop: 600,
    });

    let targetDocTop = 200;
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => {
      if (typeof top === "number") metrics.setScrollTop(top);
    });
    container.scrollTo = scrollTo;

    vi.spyOn(container, "getBoundingClientRect").mockImplementation(() => makeRect(0, 500));
    vi.spyOn(target, "getBoundingClientRect").mockImplementation(() =>
      makeRect(targetDocTop - container.scrollTop, 60),
    );

    act(() => {
      latestApi.scrollToItem(1);
    });
    expect(scrollTo).toHaveBeenCalledWith({ top: 188, behavior: "smooth" });

    // Suppose a message above target expanded by +250px while gliding.
    targetDocTop = 450;
    metrics.setScrollHeight(2250);
    fireEvent(container, new Event("scrollend"));
    act(() => {
      flushRafFrame();
      flushRafFrame();
      flushRafFrame();
    });
    expect(container.scrollTop).toBe(438);
  });

  it("cancels an active TOC settle loop immediately on user wheel input", () => {
    const view = render(<ScrollHarness itemCount={20} />);
    const container = view.getByTestId("scroller");
    const target = view.getByTestId("item-2");
    mockScrollMetrics(container, {
      scrollHeight: 5000,
      clientHeight: 500,
      scrollTop: 4500,
    });

    let targetDocTop = 400;
    vi.spyOn(container, "getBoundingClientRect").mockImplementation(() => makeRect(0, 500));
    vi.spyOn(target, "getBoundingClientRect").mockImplementation(() =>
      makeRect(targetDocTop - container.scrollTop, 60),
    );

    act(() => {
      latestApi.scrollToItem(2);
    });
    expect(container.scrollTop).toBe(388);

    // User immediately scrolls manually with wheel.
    fireEvent.wheel(container);
    container.scrollTop = 1000;
    targetDocTop = 1200;

    // Pending rAF no longer overrides the user's scroll position.
    act(() => {
      flushRafFrame();
    });
    expect(container.scrollTop).toBe(1000);
  });

  it("keeps the clicked final TOC item active when clamped at the bottom", () => {
    const view = render(<ScrollHarness itemCount={4} />);
    const container = view.getByTestId("scroller");
    const item0 = view.getByTestId("item-0");
    const item3 = view.getByTestId("item-3");
    mockScrollMetrics(container, {
      scrollHeight: 2000,
      clientHeight: 500,
      scrollTop: 0,
    });

    vi.spyOn(container, "getBoundingClientRect").mockImplementation(() => makeRect(0, 500));
    // Even at maxScrollTop (1500), item-3 sits 250px below the container top (> 24px readingTop).
    vi.spyOn(item0, "getBoundingClientRect").mockImplementation(() =>
      makeRect(0 - container.scrollTop, 60),
    );
    vi.spyOn(item3, "getBoundingClientRect").mockImplementation(() =>
      makeRect(1750 - container.scrollTop, 60),
    );

    act(() => {
      latestApi.scrollToItem(3);
      flushRafFrame();
      flushRafFrame();
    });

    expect(container.scrollTop).toBe(1500);
    expect(container.dataset.activeIndex).toBe("3");
  });

  it("settles to the true bottom after session switch when bottom messages expand", () => {
    const view = render(<ScrollHarness sessionId="session-1" />);
    const container = view.getByTestId("scroller");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 0,
    });

    view.rerender(<ScrollHarness sessionId="session-2" />);
    expect(container.scrollTop).toBe(600);

    // Bottom message materializes from 160px placeholder to 800px (+640px).
    metrics.setScrollHeight(1640);
    act(() => {
      flushRafFrame();
    });
    expect(container.scrollTop).toBe(1240);
  });

  it("never pulls scrollTop on streaming deltas when autoFollowStreaming is false", () => {
    const view = render(
      <ScrollHarness isStreaming={false} autoFollowStreaming={false} contentKey={0} />,
    );
    const container = view.getByTestId("scroller");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 1200,
      clientHeight: 400,
      scrollTop: 800,
    });

    // Even when starting right at the bottom, incoming streaming chunks leave scrollTop anchored.
    metrics.setScrollHeight(1600);
    view.rerender(<ScrollHarness isStreaming autoFollowStreaming={false} contentKey={1} />);
    expect(container.scrollTop).toBe(800);

    metrics.setScrollHeight(2100);
    view.rerender(<ScrollHarness isStreaming autoFollowStreaming={false} contentKey={2} />);
    expect(container.scrollTop).toBe(800);
  });

  it("reports item visibility and bottom proximity accurately", () => {
    const view = render(<ScrollHarness itemCount={4} />);
    const container = view.getByTestId("scroller");
    const item0 = view.getByTestId("item-0");
    const item3 = view.getByTestId("item-3");
    const metrics = mockScrollMetrics(container, {
      scrollHeight: 2000,
      clientHeight: 500,
      scrollTop: 0,
    });

    vi.spyOn(container, "getBoundingClientRect").mockImplementation(() => makeRect(0, 500));
    vi.spyOn(item0, "getBoundingClientRect").mockImplementation(() =>
      makeRect(20 - container.scrollTop, 100),
    );
    vi.spyOn(item3, "getBoundingClientRect").mockImplementation(() =>
      makeRect(1600 - container.scrollTop, 100),
    );

    expect(latestApi.isItemVisible(0)).toBe(true);
    expect(latestApi.isItemVisible(3)).toBe(false);
    expect(latestApi.isNearBottom()).toBe(false);

    metrics.setScrollTop(1480);
    expect(latestApi.isItemVisible(3)).toBe(true);
    expect(latestApi.isNearBottom()).toBe(true);
  });
});
