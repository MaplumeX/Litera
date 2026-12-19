// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let resizedHandler: (() => void) | undefined;
const unlistenResized = vi.fn();

const windowApi = {
  minimize: vi.fn(async () => {}),
  toggleMaximize: vi.fn(async () => {}),
  startDragging: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  destroy: vi.fn(async () => {}),
  isFullscreen: vi.fn(async () => false),
  onResized: vi.fn(async (handler: () => void) => {
    resizedHandler = handler;
    return unlistenResized;
  }),
};

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => windowApi,
}));

import {
  shouldStartTitlebarDrag,
  titlebarClassName,
  useMacFullscreen,
  useTitlebarWindowDrag,
  WindowControls,
} from "./WindowControls";

function MacFullscreenProbe({ override }: { override?: boolean }) {
  const fullscreen = useMacFullscreen(override);
  return <div data-testid="mac-fullscreen">{String(fullscreen)}</div>;
}

function TitlebarDragTarget() {
  const drag = useTitlebarWindowDrag();
  return <div data-testid="titlebar-drag" {...drag} />;
}

function pressPrimary(target: HTMLElement, x = 10, y = 10) {
  // Simulate the real Windows WebView2 sequence where pointer capture makes
  // every pointerdown report detail: 1, even the second click of a double-click.
  fireEvent.pointerDown(target, {
    button: 0,
    detail: 1,
    pointerId: 1,
    clientX: x,
    clientY: y,
  });
  fireEvent.pointerUp(target, { pointerId: 1, clientX: x, clientY: y });
}

function mockUserAgent(ua: string) {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(ua);
}

beforeEach(() => {
  resizedHandler = undefined;
  unlistenResized.mockClear();
  windowApi.minimize.mockClear();
  windowApi.toggleMaximize.mockClear();
  windowApi.startDragging.mockClear();
  windowApi.close.mockClear();
  windowApi.destroy.mockClear();
  windowApi.isFullscreen.mockReset().mockResolvedValue(false);
  windowApi.onResized.mockReset().mockImplementation(async (handler: () => void) => {
    resizedHandler = handler;
    return unlistenResized;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("WindowControls", () => {
  it("is hidden on macOS", () => {
    mockUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    const { queryByRole } = render(<WindowControls />);
    expect(queryByRole("button", { name: "最小化" })).toBeNull();
    expect(queryByRole("button", { name: "最大化" })).toBeNull();
    expect(queryByRole("button", { name: "关闭窗口" })).toBeNull();
  });

  it("is visible on Windows and calls window commands", () => {
    mockUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    const { getByRole } = render(<WindowControls />);
    fireEvent.click(getByRole("button", { name: "最小化" }));
    fireEvent.click(getByRole("button", { name: "最大化" }));
    fireEvent.click(getByRole("button", { name: "关闭窗口" }));
    expect(windowApi.minimize).toHaveBeenCalledTimes(1);
    expect(windowApi.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowApi.close).toHaveBeenCalledTimes(1);
    expect(windowApi.destroy).not.toHaveBeenCalled();
  });

  it("is visible on Linux", () => {
    mockUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    const { getByRole } = render(<WindowControls />);
    expect(getByRole("button", { name: "最小化" })).toBeTruthy();
    expect(getByRole("button", { name: "最大化" })).toBeTruthy();
    expect(getByRole("button", { name: "关闭窗口" })).toBeTruthy();
  });
});

describe("titlebar helpers", () => {
  it("insets the macOS header for traffic lights", () => {
    mockUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    );
    expect(titlebarClassName()).toContain("h-12");
    expect(titlebarClassName()).toContain("min-h-[48px]");
    expect(titlebarClassName()).toContain("pl-[84px]");
    expect(titlebarClassName({ trafficLightInset: false })).toContain("px-4");
    expect(titlebarClassName({ trafficLightInset: false })).not.toContain("pl-[84px]");
    expect(titlebarClassName({ trafficLightInset: false })).not.toContain("min-h-[48px]");
  });

  it("keeps default horizontal padding off macOS", () => {
    mockUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)",
    );
    expect(titlebarClassName()).toContain("px-4");
    expect(titlebarClassName()).not.toContain("pl-[84px]");
  });

  it("starts a titlebar drag at the 4px threshold", () => {
    expect(shouldStartTitlebarDrag(4, 0)).toBe(true);
    expect(shouldStartTitlebarDrag(0, 4)).toBe(true);
    expect(shouldStartTitlebarDrag(3, 0)).toBe(false);
    expect(shouldStartTitlebarDrag(3, 3)).toBe(true);
  });

  it("toggles maximize on a primary double-click without dragging", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    pressPrimary(target);
    pressPrimary(target);
    expect(windowApi.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowApi.startDragging).not.toHaveBeenCalled();
  });

  it("treats presses more than 500ms apart as two single clicks", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000);
    pressPrimary(target);
    now.mockReturnValue(1_600);
    pressPrimary(target);
    expect(windowApi.toggleMaximize).not.toHaveBeenCalled();
    expect(windowApi.startDragging).not.toHaveBeenCalled();
  });

  it("treats presses more than 10px apart as two single clicks", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    pressPrimary(target, 10, 10);
    pressPrimary(target, 30, 10); // 20px away, outside the 10px radius
    expect(windowApi.toggleMaximize).not.toHaveBeenCalled();
    expect(windowApi.startDragging).not.toHaveBeenCalled();
  });

  it("does not toggle maximize twice on a triple-click", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    pressPrimary(target);
    pressPrimary(target);
    pressPrimary(target);
    expect(windowApi.toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("does not toggle maximize or drag on a primary press", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    fireEvent.pointerDown(getByTestId("titlebar-drag"), {
      button: 0,
      detail: 1,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });
    expect(windowApi.toggleMaximize).not.toHaveBeenCalled();
    expect(windowApi.startDragging).not.toHaveBeenCalled();
  });

  it("starts dragging once after movement past 4px", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    fireEvent.pointerDown(target, {
      button: 0,
      detail: 1,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 15, clientY: 10 });
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 20, clientY: 10 });
    expect(windowApi.startDragging).toHaveBeenCalledTimes(1);
    expect(windowApi.toggleMaximize).not.toHaveBeenCalled();
  });

  it("does not drag or maximize when movement stays under 4px", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    fireEvent.pointerDown(target, {
      button: 0,
      detail: 1,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 11, clientY: 10 });
    fireEvent.pointerUp(target, { pointerId: 1, clientX: 11, clientY: 10 });
    expect(windowApi.startDragging).not.toHaveBeenCalled();
    expect(windowApi.toggleMaximize).not.toHaveBeenCalled();
  });

  it("does not start dragging after a maximize gesture", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    pressPrimary(target);
    fireEvent.pointerDown(target, {
      button: 0,
      detail: 1,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 20, clientY: 20 });
    expect(windowApi.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowApi.startDragging).not.toHaveBeenCalled();
  });

  it("ignores a non-primary pointer down", () => {
    const { getByTestId } = render(<TitlebarDragTarget />);
    const target = getByTestId("titlebar-drag");
    fireEvent.pointerDown(target, {
      button: 2,
      detail: 1,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 20, clientY: 10 });
    expect(windowApi.startDragging).not.toHaveBeenCalled();
    expect(windowApi.toggleMaximize).not.toHaveBeenCalled();
  });
});

describe("useMacFullscreen", () => {
  it("reports initial fullscreen state and updates on resize events on macOS", async () => {
    mockUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    );
    windowApi.isFullscreen.mockResolvedValue(true);
    const { getByTestId, unmount } = render(<MacFullscreenProbe />);

    await waitFor(() => {
      expect(getByTestId("mac-fullscreen").textContent).toBe("true");
    });
    expect(windowApi.onResized).toHaveBeenCalledTimes(1);

    windowApi.isFullscreen.mockResolvedValue(false);
    await act(async () => {
      resizedHandler?.();
    });
    await waitFor(() => {
      expect(getByTestId("mac-fullscreen").textContent).toBe("false");
    });

    unmount();
    expect(unlistenResized).toHaveBeenCalledTimes(1);
  });

  it("skips window IPC off macOS", () => {
    mockUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)",
    );
    const { getByTestId } = render(<MacFullscreenProbe />);
    expect(getByTestId("mac-fullscreen").textContent).toBe("false");
    expect(windowApi.isFullscreen).not.toHaveBeenCalled();
    expect(windowApi.onResized).not.toHaveBeenCalled();
  });
});
