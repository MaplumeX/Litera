// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnotationsFile, BookOpenContext } from "@/types/library";
import type { ReaderViewHandle } from "@/components/ReaderView";
import { resetLastUsedHighlightColor } from "@/lib/annotations";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));

const windowApi = {
  onCloseRequested: vi.fn(async () => () => {}),
  destroy: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  minimize: vi.fn(async () => {}),
  toggleMaximize: vi.fn(async () => {}),
  startDragging: vi.fn(async () => {}),
  isFullscreen: vi.fn(async () => false),
  onResized: vi.fn(async () => () => {}),
};

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => windowApi,
}));

vi.mock("@/lib/use-open-paths", () => ({
  useOpenPaths: () => {},
}));

vi.mock("@/lib/use-book-import", () => ({
  useBookImport: () => ({
    notices: [],
    importing: false,
    confirmOpen: false,
    confirmRequest: null,
    dismissNotice: vi.fn(),
    settleConfirm: vi.fn(),
    importFromPaths: vi.fn(),
    pushNotice: vi.fn(),
  }),
}));

vi.mock("@/components/LibraryView", () => ({
  LibraryView: ({ onOpenBook }: { onOpenBook: (id: string) => void }) => (
    <>
      <button type="button" onClick={() => onOpenBook("book1")}>
        open-book
      </button>
      <button type="button" onClick={() => onOpenBook("book2")}>
        open-book-2
      </button>
    </>
  ),
}));

vi.mock("@/components/settings/SettingsDialog", () => ({
  SettingsDialog: () => null,
}));

vi.mock("@/components/BookImportFeedback", () => ({
  BookImportConfirmDialog: () => null,
  BookImportNotices: () => null,
}));

const fillInput = vi.fn();

const readerHandle: ReaderViewHandle = {
  prev: vi.fn(),
  next: vi.fn(),
  goToFraction: vi.fn(async () => {}),
  goToTocItem: vi.fn(),
  turnToChapter: vi.fn(async () => {}),
  getChapterTicks: () => [],
  previewLabelAt: () => undefined,
  goToCfi: vi.fn(async () => true),
  setStyles: vi.fn(),
  setColumnCount: vi.fn(),
  setFlow: vi.fn(),
  goBack: vi.fn(),
  goForward: vi.fn(),
  searchBook: vi.fn(() => null),
  clearSearch: vi.fn(),
  getToc: () => [],
  getXPointer: () => null,
  goToXPointer: vi.fn(async () => {}),
  getLocation: () => ({
    cfi: "epubcfi(/6/8!/4/2,/1:0,/1:80)",
    fraction: 0.42,
    label: "第三章",
  }),
  getSelectionCfi: () => ({
    cfi: "epubcfi(/6/8!/4/2,/1:12,/1:48)",
    excerpt: "selected sentence",
  }),
  addHighlight: vi.fn(),
  removeHighlight: vi.fn(),
  initTts: vi.fn(async () => true),
  ttsSpeakOrigin: vi.fn(() => '<speak><mark name="0"/>Hello.</speak>'),
  ttsNext: vi.fn(() => undefined),
  ttsResume: vi.fn(() => '<speak><mark name="0"/>Hello.</speak>'),
  ttsSetMark: vi.fn(),
  clearTtsHighlight: vi.fn(),
  advanceTtsSection: vi.fn(async () => undefined),
  dismissSelection: () => false,
  hasSelection: () => false,
};

vi.mock("@/components/ReaderView", async () => {
  const React = await import("react");
  const nestedToc = [
    {
      href: "p1",
      label: "第一部分",
      subitems: [{ href: "c1", label: "第一章" }],
    },
    {
      href: "p2",
      label: "第二部分",
      subitems: [{ href: "c3", label: "第三章" }],
    },
  ];
  return {
    ReaderView: React.forwardRef(function MockReader(
      props: {
        fileData?: { bookId: string };
        onBookReady?: (
          toc: {
            href: string;
            label: string;
            subitems?: { href: string; label: string }[];
          }[],
        ) => void;
        onRelocate?: (
          index: number,
          fraction: number,
          label?: string,
          chapterHref?: string,
          cfi?: string,
        ) => void;
        onHighlight?: (selection: { cfi: string; excerpt: string }) => void;
        onSelectionCapture?: (capture: { text: string; chapterHref?: string }) => void;
        onUpdateHighlight?: (
          id: string,
          patch: { color?: "yellow" | "green" | "blue" | "pink" | "orange"; note?: string | null },
        ) => void;
        onDeleteHighlight?: (id: string) => void;
        highlights?: { id: string; excerpt: string }[];
      },
      ref: React.ForwardedRef<ReaderViewHandle>,
    ) {
      React.useImperativeHandle(ref, () => readerHandle);
      React.useEffect(() => {
        props.onBookReady?.(nestedToc);
      }, [props.fileData?.bookId, props.onBookReady]);
      return (
        <>
          <button
            type="button"
            onClick={() =>
              props.onHighlight?.({
                cfi: "epubcfi(/6/8!/4/2,/1:12,/1:48)",
                excerpt: "selected sentence",
              })
            }
          >
            fake-highlight
          </button>
          <button
            type="button"
            onClick={() => props.onSelectionCapture?.({ text: "quoted" })}
          >
            fake-ask
          </button>
          <button
            type="button"
            onClick={() => props.onRelocate?.(0, 0.2, "第一章", "c1")}
          >
            fake-relocate-c1
          </button>
          <button
            type="button"
            onClick={() => props.onRelocate?.(1, 0.8, "第三章", "c3")}
          >
            fake-relocate-c3
          </button>
          {props.highlights?.map((highlight) => (
            <span key={highlight.id}>
              <button
                type="button"
                onClick={() =>
                  props.onUpdateHighlight?.(highlight.id, { color: "green", note: "why I marked" })
                }
              >
                fake-edit
              </button>
              <button
                type="button"
                onClick={() => {
                  props.onUpdateHighlight?.(highlight.id, { note: "why I marked" });
                  props.onUpdateHighlight?.(highlight.id, { color: "green" });
                }}
              >
                fake-edit-split
              </button>
              <button
                type="button"
                onClick={() => {
                  props.onDeleteHighlight?.(highlight.id);
                  props.onUpdateHighlight?.(highlight.id, { note: "late" });
                }}
              >
                fake-delete-then-note
              </button>
            </span>
          ))}
        </>
      );
    }),
  };
});

vi.mock("@/components/chat/ChatWorkspace", async () => {
  const React = await import("react");
  return {
    ChatWorkspace: React.forwardRef(function MockChat(
      _props: unknown,
      ref: React.ForwardedRef<{ fillInput: (text: string, chapterHref?: string) => void; scrollToMessage: (index: number) => void }>,
    ) {
      React.useImperativeHandle(ref, () => ({ fillInput, scrollToMessage: vi.fn() }));
      return <div />;
    }),
  };
});

vi.mock("@/components/guide/GuideWorkspace", async () => {
  const React = await import("react");
  return {
    GuideWorkspace: React.forwardRef(function MockGuide(_props: unknown, ref: React.ForwardedRef<unknown>) {
      React.useImperativeHandle(ref, () => ({
        fillInput,
        guideTo: vi.fn(),
        guideChapter: vi.fn(),
        scrollToMessage: vi.fn(),
        scrollToStep: vi.fn(),
        scrollToChapter: vi.fn(),
        scrollToQuestion: vi.fn(),
        openSettings: vi.fn(),
      }));
      return <div />;
    }),
  };
});

import App from "./App";

const openContext: BookOpenContext = {
  name: "book.epub",
  title: "测试书",
  bookId: "book1",
  contentVersion: "v1",
  lastFraction: 0.1,
};

const emptyFile: AnnotationsFile = {
  schemaVersion: 1,
  bookmarks: [],
  highlights: [],
};

function setupInvoke() {
  invokeMock.mockImplementation((cmd: string, args?: unknown) => {
    if (cmd === "get_book_open_context") {
      const bookId = (args as { bookId?: string } | undefined)?.bookId;
      if (bookId === "book2") {
        return Promise.resolve({
          ...openContext,
          bookId: "book2",
          title: "另一本书",
          name: "book2.epub",
        });
      }
      return Promise.resolve(openContext);
    }
    if (cmd === "open_book_bytes") return Promise.resolve(new ArrayBuffer(8));
    if (cmd === "get_annotations") return Promise.resolve(emptyFile);
    if (cmd === "save_annotations") return Promise.resolve(undefined);
    if (cmd === "update_reading_state") return Promise.resolve(undefined);
    return Promise.resolve(undefined);
  });
}

async function openReader() {
  const screen = render(<App />);
  await act(async () => {
    fireEvent.click(screen.getByText("open-book"));
  });
  await waitFor(() => {
    expect(screen.getByLabelText("目录、标注与搜索")).toBeTruthy();
  });
  return screen;
}

beforeEach(() => {
  resetLastUsedHighlightColor();
  invokeMock.mockReset();
  fillInput.mockReset();
  windowApi.onCloseRequested.mockClear();
  windowApi.destroy.mockClear();
  windowApi.close.mockClear();
  windowApi.minimize.mockClear();
  windowApi.toggleMaximize.mockClear();
  windowApi.startDragging.mockClear();
  windowApi.isFullscreen.mockReset().mockResolvedValue(false);
  windowApi.onResized.mockReset().mockResolvedValue(() => {});
  setupInvoke();
  localStorage.removeItem("litera.chat-panel-width");
  localStorage.removeItem("litera.defaultReaderMode");
  localStorage.removeItem("litera.agent-book-width");
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
});

afterEach(() => {
  cleanup();
  localStorage.removeItem("litera.chat-panel-width");
  localStorage.removeItem("litera.defaultReaderMode");
  localStorage.removeItem("litera.agent-book-width");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reader annotation chrome", () => {
  it("opens the overlay drawer and is exclusive with TOC", async () => {
    const screen = await openReader();
    expect(screen.getByTestId("reader-book-cell").contains(screen.getByTestId("reader-progress-bar"))).toBe(true);
    expect(screen.getByText("Chapter 1")).toBeTruthy();
    expect(screen.getByText("10%")).toBeTruthy();
    // Contents and Annotations share one panel and switch by tab.
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    expect(screen.getByRole("tab", { name: "目录" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "标注" }));
    expect(screen.getByText("添加书签")).toBeTruthy();
    expect(screen.getByText("还没有书签")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "目录" }));
    expect(screen.queryByText("添加书签")).toBeNull();
    expect(screen.getByRole("navigation", { name: "目录" })).toBeTruthy();

    // Reopening returns to the last tab.
    fireEvent.click(screen.getByRole("tab", { name: "标注" }));
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    expect(screen.getByText("添加书签")).toBeTruthy();
  });

  it("opens find-in-book with Ctrl+F and jumps to a match", async () => {
    vi.mocked(readerHandle.searchBook).mockImplementationOnce(() =>
      (async function* () {
        yield {
          label: "第三章",
          subitems: [
            { cfi: "epubcfi(/6/8!/4/2/1:4)", excerpt: { pre: "走到", match: "河边", post: "" } },
          ],
        };
        yield "done";
      })(),
    );
    const screen = await openReader();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(screen.getByRole("tab", { name: "搜索" }).getAttribute("aria-selected")).toBe("true");
    const field = screen.getByRole("searchbox", { name: "在书中搜索" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "河边" } });
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    await waitFor(() => expect(screen.getByText("共 1 处")).toBeTruthy());
    expect(readerHandle.searchBook).toHaveBeenCalledWith("河边");
    const hit = screen.getAllByRole("button").find((el) => el.textContent === "走到河边");
    fireEvent.click(hit!);
    expect(readerHandle.goToCfi).toHaveBeenCalledWith("epubcfi(/6/8!/4/2/1:4)");
    // The panel stays open so the next match is one click away.
    expect(screen.getByRole("searchbox", { name: "在书中搜索" })).toBeTruthy();
  });

  it("saves a bookmark snapshot without writing BookRecord fields", async () => {
    const screen = await openReader();
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    fireEvent.click(screen.getByRole("tab", { name: "标注" }));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("添加书签"));
    });
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "save_annotations",
        expect.objectContaining({
          bookId: "book1",
          data: expect.objectContaining({
            schemaVersion: 1,
            bookmarks: [
              expect.objectContaining({
                cfi: "epubcfi(/6/8!/4/2,/1:0,/1:80)",
                fraction: 0.42,
                label: "第三章",
              }),
            ],
            highlights: [],
          }),
        }),
      );
    });
    const payload = invokeMock.mock.calls.find((call) => call[0] === "save_annotations")?.[1] as {
      data: AnnotationsFile;
    };
    expect(payload.data).not.toHaveProperty("notes");
    expect(JSON.stringify(payload.data)).not.toContain("color");
  });

  it("shows annotations a Sync merged while the book was open, and edits keep them", async () => {
    const synced: AnnotationsFile = {
      schemaVersion: 1,
      highlights: [],
      bookmarks: [
        {
          id: "from-other-device",
          cfi: "epubcfi(/6/2!/4/2)",
          fraction: 0.1,
          createdAt: "2026-01-01T00:00:00.000Z",
          label: "另一台设备",
        },
      ],
    };
    const screen = await openReader();
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    fireEvent.click(screen.getByRole("tab", { name: "标注" }));

    // A sync pass lands and rewrites the book's annotations on disk.
    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_annotations") return Promise.resolve(synced);
      return Promise.resolve(cmd === "open_book_bytes" ? new ArrayBuffer(8) : undefined);
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent("litera:sync-applied", { detail: {} }));
    });
    await waitFor(() => {
      expect(screen.getByText("另一台设备")).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByLabelText("添加书签"));
    });
    const payload = invokeMock.mock.calls.find((call) => call[0] === "save_annotations")?.[1] as {
      data: AnnotationsFile;
      base: AnnotationsFile;
    };
    // The edit starts from the synced file, so it is not a deletion.
    expect(payload.base).toEqual(synced);
    expect(payload.data.bookmarks.map((item) => item.id)).toContain("from-other-device");
  });

  it("does not overwrite annotations after a corrupt load", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_book_open_context") return Promise.resolve(openContext);
      if (cmd === "open_book_bytes") return Promise.resolve(new ArrayBuffer(8));
      if (cmd === "get_annotations") {
        return Promise.reject({ code: "StorageCorrupt", message: "bad json" });
      }
      if (cmd === "save_annotations") return Promise.resolve(undefined);
      if (cmd === "update_reading_state") return Promise.resolve(undefined);
      return Promise.resolve(undefined);
    });
    const screen = await openReader();
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("bad json");
    });
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    fireEvent.click(screen.getByRole("tab", { name: "标注" }));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("添加书签"));
    });
    expect(invokeMock.mock.calls.some((call) => call[0] === "save_annotations")).toBe(
      false,
    );
  });

  it("expands chat then fills input when asking the agent", async () => {
    const screen = await openReader();
    expect(screen.getByLabelText("显示对话")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("fake-ask"));
    });
    await waitFor(() => {
      expect(screen.getByLabelText("隐藏对话")).toBeTruthy();
      expect(fillInput).toHaveBeenCalledWith("quoted", undefined);
    });
  });

  it("marks title and spacer as drag regions and closes via close()", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    const screen = await openReader();
    const header = screen.container.querySelector("header");
    expect(header).toBeTruthy();
    expect(header!.hasAttribute("data-titlebar-drag")).toBe(false);
    expect(header!.querySelectorAll("[data-titlebar-drag]")).toHaveLength(2);
    const toolbarNames = [
      "返回书库",
      "目录、标注与搜索",
      "字体与主题",
      "阅读",
      "Agent",
      "显示对话",
      "关闭窗口",
    ];
    const headerButtons = [...header!.querySelectorAll("button")].map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(headerButtons.filter((name) => name && toolbarNames.includes(name))).toEqual(
      toolbarNames,
    );
    for (const name of toolbarNames) {
      expect(screen.getByRole("button", { name }).hasAttribute("data-titlebar-drag")).toBe(false);
    }
    fireEvent.click(screen.getByRole("button", { name: "关闭窗口" }));
    expect(windowApi.close).toHaveBeenCalledTimes(1);
    expect(windowApi.destroy).not.toHaveBeenCalled();

    const spacer = header!.querySelectorAll("[data-titlebar-drag]")[1];
    // Double-click detection is time/position based (Windows WebView2 reports
    // detail: 1 for every pointerdown once pointer capture is involved).
    fireEvent.pointerDown(spacer, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(spacer, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerDown(spacer, { button: 0, detail: 1, pointerId: 1, clientX: 10, clientY: 10 });
    expect(windowApi.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowApi.startDragging).not.toHaveBeenCalled();
  });

  it("places TOC and annotations next to the book toggle in agent mode", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    const screen = await openReader();
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    const header = screen.container.querySelector("header");
    expect(header).toBeTruthy();
    const toolbarNames = [
      "返回书库",
      "会话列表",
      "字体与主题",
      "目录、标注与搜索",
      "阅读",
      "Agent",
      "显示书籍",
      "关闭窗口",
    ];
    const headerButtons = [...header!.querySelectorAll("button")].map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(headerButtons.filter((name) => name && toolbarNames.includes(name))).toEqual(
      toolbarNames,
    );
  });

  it("insets the macOS reader header and hides custom window buttons", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    );
    const screen = await openReader();
    const header = screen.container.querySelector("header");
    expect(header?.className).toContain("pl-[84px]");
    expect(screen.queryByRole("button", { name: "最小化" })).toBeNull();
    expect(screen.queryByRole("button", { name: "最大化" })).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭窗口" })).toBeNull();
    expect(screen.getByRole("button", { name: "返回书库" })).toBeTruthy();
  });

  it("drops the macOS reader header inset in native fullscreen", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    );
    windowApi.isFullscreen.mockResolvedValue(true);
    const screen = await openReader();
    const header = screen.container.querySelector("header");
    await waitFor(() => {
      expect(header?.className).not.toContain("pl-[84px]");
      expect(header?.className).toContain("px-4");
    });
  });

  it("saves a highlight from the selection action", async () => {
    const screen = await openReader();
    await act(async () => {
      fireEvent.click(screen.getByText("fake-highlight"));
    });
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "save_annotations",
        expect.objectContaining({
          bookId: "book1",
          data: expect.objectContaining({
            highlights: [
              expect.objectContaining({
                cfi: "epubcfi(/6/8!/4/2,/1:12,/1:48)",
                excerpt: "selected sentence",
                color: "yellow",
              }),
            ],
          }),
        }),
      );
    });
  });

  it("saves color and note updates from the in-page editor", async () => {
    const screen = await openReader();
    await act(async () => {
      fireEvent.click(screen.getByText("fake-highlight"));
    });
    await waitFor(() => {
      expect(screen.getByText("fake-edit")).toBeTruthy();
    });
    await act(async () => {
      fireEvent.click(screen.getByText("fake-edit"));
    });
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "save_annotations",
        expect.objectContaining({
          bookId: "book1",
          data: expect.objectContaining({
            highlights: [
              expect.objectContaining({
                color: "green",
                note: "why I marked",
              }),
            ],
          }),
        }),
      );
    });
  });

  it("keeps both patches when note and color commit in the same tick", async () => {
    const screen = await openReader();
    await act(async () => {
      fireEvent.click(screen.getByText("fake-highlight"));
    });
    await waitFor(() => {
      expect(screen.getByText("fake-edit-split")).toBeTruthy();
    });
    await act(async () => {
      fireEvent.click(screen.getByText("fake-edit-split"));
    });
    await waitFor(() => {
      const payload = invokeMock.mock.calls
        .filter((call) => call[0] === "save_annotations")
        .at(-1)?.[1] as { data: AnnotationsFile };
      expect(payload.data.highlights).toEqual([
        expect.objectContaining({
          color: "green",
          note: "why I marked",
        }),
      ]);
    });
  });

  it("does not resurrect a highlight when a note commit races with delete", async () => {
    const screen = await openReader();
    await act(async () => {
      fireEvent.click(screen.getByText("fake-highlight"));
    });
    await waitFor(() => {
      expect(screen.getByText("fake-delete-then-note")).toBeTruthy();
    });
    await act(async () => {
      fireEvent.click(screen.getByText("fake-delete-then-note"));
    });
    await waitFor(() => {
      const payload = invokeMock.mock.calls
        .filter((call) => call[0] === "save_annotations")
        .at(-1)?.[1] as { data: AnnotationsFile };
      expect(payload.data.highlights).toEqual([]);
    });
  });

  it("restores a previously saved chat panel width on expand", async () => {
    localStorage.setItem("litera.chat-panel-width", "35");
    const screen = await openReader();
    fireEvent.click(screen.getByText("fake-ask"));
    await waitFor(() => {
      expect(screen.getByTestId("reader-shell").style.gridTemplateColumns).toBe("1fr 35%");
    });
  });
});

describe("reader TOC drawer resize", () => {
  function mockDrawerRects(drawer: HTMLElement, container: HTMLElement) {
    vi.spyOn(drawer, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 224,
      bottom: 600,
      width: 224,
      height: 600,
      toJSON() {
        return {};
      },
    });
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON() {
        return {};
      },
    });
  }

  async function openToc() {
    const screen = await openReader();
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    const drawer = screen.container.querySelector(".reader-drawer-in") as HTMLElement | null;
    const container = drawer?.parentElement as HTMLElement | null;
    expect(drawer).toBeTruthy();
    expect(container).toBeTruthy();
    mockDrawerRects(drawer!, container!);
    return { screen, drawer: drawer!, container: container! };
  }

  it("shows a drag handle on the drawer's right edge", async () => {
    const { screen } = await openToc();
    const handle = screen.getByRole("separator", { orientation: "vertical" });
    expect(handle.className).toContain("cursor-col-resize");
    expect(handle.className).toContain("hover:bg-primary/30");
  });

  it("starts at the default 224px width when nothing is saved", async () => {
    localStorage.removeItem("toc-sidebar-width");
    const { drawer } = await openToc();
    expect(drawer.style.width).toBe("224px");
  });

  it("restores a saved width on open", async () => {
    localStorage.setItem("toc-sidebar-width", "300");
    const { drawer } = await openToc();
    expect(drawer.style.width).toBe("300px");
  });

  it("drags to resize the drawer and persists the width", async () => {
    const { screen, drawer } = await openToc();
    const handle = screen.getByRole("separator", { orientation: "vertical" });
    fireEvent.pointerDown(handle, { clientX: 224, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 324, button: 0 });
    fireEvent.pointerUp(handle, { clientX: 324, button: 0 });
    expect(drawer.style.width).toBe("324px");
    expect(localStorage.getItem("toc-sidebar-width")).toBe("324");
  });

  it("clamps the width to the minimum while dragging", async () => {
    const { screen, drawer } = await openToc();
    const handle = screen.getByRole("separator", { orientation: "vertical" });
    fireEvent.pointerDown(handle, { clientX: 224, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 0, button: 0 });
    expect(drawer.style.width).toBe("160px");
  });

  it("clamps the width to the container on drag", async () => {
    const { screen, drawer } = await openToc();
    const handle = screen.getByRole("separator", { orientation: "vertical" });
    fireEvent.pointerDown(handle, { clientX: 224, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 2000, button: 0 });
    // The panel floats 8px in from both edges of its 800px cell.
    expect(drawer.style.width).toBe("768px");
  });

  it("keeps the width after closing and reopening the drawer", async () => {
    const { screen, drawer } = await openToc();
    const handle = screen.getByRole("separator", { orientation: "vertical" });
    fireEvent.pointerDown(handle, { clientX: 224, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 324, button: 0 });
    fireEvent.pointerUp(handle, { clientX: 324, button: 0 });
    expect(drawer.style.width).toBe("324px");

    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    expect(screen.queryByRole("separator", { orientation: "vertical" })).toBeNull();
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    const reopened = screen.container.querySelector(".reader-drawer-in") as HTMLElement | null;
    expect(reopened?.style.width).toBe("324px");
  });
});

describe("reader TOC nested collapse", () => {
  function tocNav(screen: ReturnType<typeof render>) {
    return screen.getByRole("navigation", { name: "目录" });
  }

  async function openTocDrawer(screen: ReturnType<typeof render>) {
    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    await waitFor(() => {
      expect(within(tocNav(screen)).getByText("第一部分")).toBeTruthy();
    });
    return tocNav(screen);
  }

  it("keeps extra expansions after closing and reopening the drawer", async () => {
    const screen = await openReader();
    let nav = await openTocDrawer(screen);
    expect(within(nav).queryByText("第一章")).toBeNull();
    vi.mocked(readerHandle.goToTocItem).mockClear();
    fireEvent.click(within(nav).getAllByLabelText("展开")[0]);
    expect(within(nav).getByText("第一章")).toBeTruthy();
    expect(readerHandle.goToTocItem).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("目录、标注与搜索"));
    expect(screen.queryByText("第一部分")).toBeNull();

    nav = await openTocDrawer(screen);
    expect(within(nav).getByText("第一章")).toBeTruthy();
  });

  it("jumps and closes the drawer when a title with href is clicked", async () => {
    const screen = await openReader();
    fireEvent.click(screen.getByText("fake-relocate-c1"));
    const nav = await openTocDrawer(screen);
    vi.mocked(readerHandle.goToTocItem).mockClear();
    fireEvent.click(within(nav).getByText("第一章"));
    expect(readerHandle.goToTocItem).toHaveBeenCalledWith("c1");
    expect(screen.queryByText("第一部分")).toBeNull();
  });

  it("resets expansions when switching books", async () => {
    const screen = await openReader();
    const nav = await openTocDrawer(screen);
    fireEvent.click(within(nav).getAllByLabelText("展开")[0]);
    expect(within(nav).getByText("第一章")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByLabelText("返回书库"));
    });
    await waitFor(() => {
      expect(screen.getByText("open-book-2")).toBeTruthy();
    });
    await act(async () => {
      fireEvent.click(screen.getByText("open-book-2"));
    });
    await waitFor(() => {
      expect(screen.getByLabelText("目录、标注与搜索")).toBeTruthy();
    });

    const nextNav = await openTocDrawer(screen);
    expect(within(nextNav).queryByText("第一章")).toBeNull();
  });

  it("expands the current chapter path without collapsing extra branches", async () => {
    const screen = await openReader();
    fireEvent.click(screen.getByText("fake-relocate-c1"));
    const nav = await openTocDrawer(screen);
    expect(within(nav).getByText("第一章")).toBeTruthy();
    expect(within(nav).queryByText("第三章")).toBeNull();

    fireEvent.click(screen.getByText("fake-relocate-c3"));
    expect(within(nav).getByText("第一章")).toBeTruthy();
    expect(within(nav).getByText("第三章")).toBeTruthy();
  });

  it("expand-all reveals the tree and collapse-all keeps the current path", async () => {
    const screen = await openReader();
    fireEvent.click(screen.getByText("fake-relocate-c1"));
    const nav = await openTocDrawer(screen);
    expect(within(nav).queryByText("第三章")).toBeNull();

    fireEvent.click(screen.getByLabelText("全部展开"));
    expect(within(nav).getByText("第三章")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("全部折叠"));
    expect(within(nav).getByText("第一章")).toBeTruthy();
    expect(within(nav).queryByText("第三章")).toBeNull();
  });
});
