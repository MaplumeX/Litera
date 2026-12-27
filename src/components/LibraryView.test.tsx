// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookRecord, ImportBookResult, TrashEntry } from "@/types/library";

const invokeMock = vi.fn();
const dragDrop: {
  handler?: (event: { payload: { type: string; paths: string[] } }) => void;
} = {};
const windowApi = {
  minimize: vi.fn(async () => {}),
  toggleMaximize: vi.fn(async () => {}),
  startDragging: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  destroy: vi.fn(async () => {}),
  isFullscreen: vi.fn(async () => false),
  onResized: vi.fn(async () => () => {}),
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
  convertFileSrc: (path: string) => path,
}));

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => windowApi,
}));

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onDragDropEvent: vi.fn(async (handler: (event: { payload: { type: string; paths: string[] } }) => void) => {
      dragDrop.handler = handler;
      return () => {
        dragDrop.handler = undefined;
      };
    }),
  }),
}));

vi.mock("@/lib/book-utils", () => ({
  extractEpubMetadata: vi.fn(async () => ({
    title: "Extracted Title",
    author: "Extracted Author",
    description: "A summary",
    publisher: "Pub",
    language: "en",
    series: "Saga · 1",
    coverBytes: null,
  })),
}));

import { LibraryView } from "@/components/LibraryView";
import { setLocale } from "@/lib/i18n";
import { formatLibraryTimestamp } from "@/lib/library-shelf";
import {
  LIBRARY_SIDEBAR_COLLAPSED_KEY,
  LIBRARY_SIDEBAR_WIDTH_KEY,
  LIBRARY_SORT_KEY,
  LIBRARY_SORT_ORDER_KEY,
  LIBRARY_STATUS_FILTER_KEY,
  LIBRARY_VIEW_KEY,
} from "@/lib/library-shelf-prefs";

const book: BookRecord = {
  id: "book-1",
  title: "Stored Title",
  author: "Author",
  coverPath: "",
  filePath: "/tmp/book.epub",
  importedAt: "2026-01-01T00:00:00+00:00",
  readingStatus: "unread",
};

/** The main shelf grid or list, as opposed to the Continue reading strip. */
function mainShelf(): HTMLElement {
  return document.querySelector('[data-shelf="main"]') as HTMLElement;
}

/** Ctrl-click a book: the shelf's way into select mode with it selected. */
function ctrlClick(el: HTMLElement) {
  fireEvent.click(el, { ctrlKey: true });
}

/** Pick a radio item from the shelf header's sort menu. */
async function pickSortItem(name: string) {
  const trigger = document.querySelector("[data-sort-order]") as HTMLElement;
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  const item = await waitFor(() => {
    const found = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ).find((el) => el.textContent === name);
    if (!found) throw new Error(`no sort item ${name}`);
    return found;
  });
  item.click();
}

function setupInvoke(handlers: Record<string, (args?: unknown) => unknown> = {}) {
  invokeMock.mockImplementation((cmd: string, args?: unknown) => {
    if (cmd in handlers) {
      return Promise.resolve(handlers[cmd](args));
    }
    if (cmd === "list_books") {
      return Promise.resolve([book]);
    }
    if (cmd === "list_trashed_books") {
      return Promise.resolve([]);
    }
    return Promise.resolve(undefined);
  });
}

beforeEach(() => {
  // A test that switches the locale must not leak it into the next one.
  setLocale("zh-CN");
  invokeMock.mockReset();
  dragDrop.handler = undefined;
  windowApi.minimize.mockClear();
  windowApi.toggleMaximize.mockClear();
  windowApi.startDragging.mockClear();
  windowApi.close.mockClear();
  windowApi.destroy.mockClear();
  windowApi.isFullscreen.mockReset().mockResolvedValue(false);
  windowApi.onResized.mockReset().mockResolvedValue(() => {});
  localStorage.removeItem(LIBRARY_SORT_KEY);
  localStorage.removeItem(LIBRARY_SORT_ORDER_KEY);
  localStorage.removeItem(LIBRARY_STATUS_FILTER_KEY);
  localStorage.removeItem(LIBRARY_VIEW_KEY);
  localStorage.removeItem(LIBRARY_SIDEBAR_COLLAPSED_KEY);
  localStorage.removeItem(LIBRARY_SIDEBAR_WIDTH_KEY);
  setupInvoke();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("LibraryView", () => {
  it("shows a duplicate banner with an open action and does not use alert", async () => {
    const onOpenBook = vi.fn();
    const alert = vi.spyOn(window, "alert");
    const duplicate: ImportBookResult = {
      status: "duplicate",
      bookId: "book-1",
      title: "Stored Title",
      name: "copy.epub",
    };
    setupInvoke({
      list_books: () => [book],
      import_book: () => [duplicate],
    });

    const { findByText, getByRole, queryByText } = render(
      <LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "导入书籍" }).click();

    expect(await findByText("《Stored Title》已在书库")).toBeTruthy();
    expect(queryByText("继续阅读")).toBeNull();
    getByRole("button", { name: "打开" }).click();
    expect(onOpenBook).toHaveBeenCalledWith("book-1");
    expect(alert).not.toHaveBeenCalled();
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "save_book_metadata")).toBe(false);
    alert.mockRestore();
  });

  it("swaps the shelf for Reading stats, and goes back on a filter or a search", async () => {
    setupInvoke({ list_books: () => [book], get_reading_logs: () => [] });
    const { findByText, getByRole, getByPlaceholderText, queryByRole, queryByText } = render(
      <LibraryView onOpenBook={vi.fn()} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");

    const entry = getByRole("button", { name: "阅读统计" });
    fireEvent.click(entry);
    expect(await findByText(/从现在开始记录阅读时长/)).toBeTruthy();
    expect(entry.getAttribute("aria-current")).toBe("page");
    expect(queryByText("Stored Title")).toBeNull();

    fireEvent.click(getByRole("button", { name: /^全部/ }));
    expect(await findByText("Stored Title")).toBeTruthy();
    expect(entry.getAttribute("aria-current")).toBeNull();

    fireEvent.click(entry);
    expect(await findByText(/从现在开始记录阅读时长/)).toBeTruthy();
    fireEvent.change(getByPlaceholderText(/搜索/), { target: { value: "Stored" } });
    expect(await findByText("Stored Title")).toBeTruthy();
    expect(queryByRole("group", { name: "过去一年" })).toBeNull();
  });

  it("asks before overwrite and discards the staged import on cancel", async () => {
    const overwrite: ImportBookResult = {
      status: "overwrite",
      bookId: "book-1",
      title: "Stored Title",
      importId: "imp-1",
      name: "book.epub",
    };
    setupInvoke({
      list_books: () => [book],
      import_book: () => [overwrite],
      discard_import: () => undefined,
    });

    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "导入书籍" }).click();

    expect(await findByText("覆盖「Stored Title」？")).toBeTruthy();
    expect(await findByText("将用新文件替换这本书。阅读进度、设置和会话会保留。")).toBeTruthy();
    getByRole("button", { name: "取消" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("discard_import", {
        bookId: "book-1",
        importId: "imp-1",
      });
    });
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "save_book_metadata")).toBe(false);
  });

  it("commits an overwrite after confirm", async () => {
    const overwrite: ImportBookResult = {
      status: "overwrite",
      bookId: "book-1",
      title: "Stored Title",
      importId: "imp-1",
      name: "book.epub",
    };
    setupInvoke({
      list_books: () => [book],
      import_book: () => [overwrite],
      read_import_bytes: () => new ArrayBuffer(8),
      save_book_metadata: () => book,
    });

    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "导入书籍" }).click();
    await findByText("覆盖「Stored Title」？");
    getByRole("button", { name: "覆盖" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "save_book_metadata",
        expect.objectContaining({
          bookId: "book-1",
          importId: "imp-1",
          title: "Extracted Title",
          description: "A summary",
          publisher: "Pub",
          language: "en",
          series: "Saga · 1",
        }),
      );
    });
  });

  it("shows import failures in a banner instead of alert", async () => {
    const alert = vi.spyOn(window, "alert");
    setupInvoke({
      list_books: () => [book],
      import_book: () => {
        throw { code: "StorageIo", message: "disk full" };
      },
    });

    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "导入书籍" }).click();

    expect(await findByText("导入失败：disk full")).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it("ignores a cancelled file picker", async () => {
    setupInvoke({
      list_books: () => [book],
      import_book: () => {
        throw { code: "Cancelled", message: "No file selected" };
      },
    });

    const { findByText, getByRole, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "导入书籍" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("import_book", undefined);
    });
    expect(queryByText(/导入失败/)).toBeNull();
  });

  it("enters select mode so cover clicks toggle instead of opening, and batch delete confirms once", async () => {
    const onOpenBook = vi.fn();
    const second: BookRecord = { ...book, id: "book-2", title: "Second Book" };
    setupInvoke({
      list_books: () => [book, second],
      delete_book: () => undefined,
    });

    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    ctrlClick(getByLabelText("Stored Title"));
    expect(await findByText("已选 1")).toBeTruthy();

    getByLabelText("Second Book").click();
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(await findByText("已选 2")).toBeTruthy();

    getByRole("button", { name: "删除" }).click();
    expect(await findByText("删除 2 本书？")).toBeTruthy();
    expect(await findByText("这些书及其会话会移入回收站，30 天内可恢复。")).toBeTruthy();

    within(getByRole("alertdialog")).getByRole("button", { name: "取消" }).click();
    await waitFor(() => {
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === "delete_book")).toBe(false);
    });

    getByRole("button", { name: "删除" }).click();
    await findByText("删除 2 本书？");
    within(getByRole("alertdialog")).getByRole("button", { name: "删除" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("delete_book", { bookId: "book-1" });
      expect(invokeMock).toHaveBeenCalledWith("delete_book", { bookId: "book-2" });
    });
  });

  it("imports dropped files one path at a time so later files see committed hashes", async () => {
    const overwrite: ImportBookResult = {
      status: "overwrite",
      bookId: "book-1",
      title: "Stored Title",
      importId: "imp-1",
      name: "a.epub",
    };
    const duplicate: ImportBookResult = {
      status: "duplicate",
      bookId: "book-1",
      title: "Stored Title",
      name: "b.epub",
    };
    const seen: string[][] = [];
    setupInvoke({
      list_books: () => [book],
      import_paths: (args) => {
        const paths = (args as { paths: string[] }).paths;
        seen.push(paths);
        return paths[0] === "/tmp/a.epub" ? [overwrite] : [duplicate];
      },
      read_import_bytes: () => new ArrayBuffer(8),
      save_book_metadata: () => book,
    });

    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    await waitFor(() => expect(dragDrop.handler).toBeTruthy());

    await act(async () => {
      dragDrop.handler?.({
        payload: {
          type: "drop",
          paths: ["/tmp/a.epub", "/tmp/notes.txt", "/tmp/b.epub"],
        },
      });
    });

    expect(await findByText("覆盖「Stored Title」？")).toBeTruthy();
    expect(seen).toEqual([["/tmp/a.epub"]]);
    within(getByRole("alertdialog")).getByRole("button", { name: "覆盖" }).click();

    expect(await findByText("《Stored Title》已在书库")).toBeTruthy();
    expect(seen).toEqual([["/tmp/a.epub"], ["/tmp/b.epub"]]);
  });

  it("confirms a single delete with the book title", async () => {
    setupInvoke({
      list_books: () => [book],
      delete_book: () => undefined,
    });

    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.contextMenu(getByLabelText("Stored Title"));
    (await waitFor(() => getByRole("menuitem", { name: "删除…" }))).click();

    expect(await findByText("删除「Stored Title」？")).toBeTruthy();
    expect(await findByText("该书及其会话会移入回收站，30 天内可恢复。")).toBeTruthy();
    getByRole("button", { name: "删除" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("delete_book", { bookId: "book-1" });
    });
  });

  it("marks title and spacer as drag regions and keeps search and actions clickable", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    const { findByText, container, getByPlaceholderText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");

    const header = container.querySelector("header");
    expect(header).toBeTruthy();
    const title = getByRole("heading", { name: "Litera" });
    expect(title.className).toContain("text-sm");
    expect(title.className).toContain("font-medium");
    expect(title.className).not.toContain("text-lg");
    expect(title.className).not.toContain("font-semibold");
    expect(header!.hasAttribute("data-titlebar-drag")).toBe(false);
    // With the sidebar docked, the brand row sits atop it and the titlebar
    // keeps a spacer on each side of search.
    expect(header!.contains(title)).toBe(false);
    expect(title.hasAttribute("data-titlebar-drag")).toBe(true);
    expect(title.parentElement!.querySelectorAll("[data-titlebar-drag]")).toHaveLength(2);
    expect(header!.querySelectorAll("[data-titlebar-drag]")).toHaveLength(2);
    expect(getByPlaceholderText("搜索书名、作者、系列…").hasAttribute("data-titlebar-drag")).toBe(false);
    for (const name of ["切换侧边栏", "设置", "最小化", "最大化", "关闭窗口"]) {
      expect(getByRole("button", { name }).hasAttribute("data-titlebar-drag")).toBe(false);
    }

    getByRole("button", { name: "关闭窗口" }).click();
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

  it("insets the macOS library header and hides custom window buttons", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    );
    const { findByText, container, getByRole, queryByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");

    // The docked sidebar starts at the window's left edge, so it takes the
    // traffic-light inset and the titlebar beside it does not.
    const sidebar = getByRole("navigation", { name: "筛选" }).closest("aside") as HTMLElement;
    expect(sidebar.style.width).toBe("232px");
    const brandRow = getByRole("heading", { name: "Litera" }).parentElement;
    expect(brandRow?.className).toContain("pl-[84px]");
    expect(brandRow?.className).toContain("overflow-hidden");
    const header = container.querySelector("header");
    expect(header?.className).not.toContain("pl-[84px]");

    // Resizing narrower stops at the macOS floor so the brand row keeps room.
    const handle = getByRole("separator", { name: "调整侧边栏宽度" });
    fireEvent.pointerDown(handle, { clientX: 232, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 100, button: 0 });
    await waitFor(() => expect(sidebar.style.width).toBe("224px"));
    fireEvent.pointerUp(handle, { clientX: 100, button: 0 });
    expect(localStorage.getItem(LIBRARY_SIDEBAR_WIDTH_KEY)).toBe("224");

    getByRole("button", { name: "切换侧边栏" }).click();
    await waitFor(() => {
      expect(header?.className).toContain("pl-[84px]");
    });
    expect(header?.closest(".rounded-xl")).toBeNull();
    expect(queryByRole("button", { name: "最小化" })).toBeNull();
    expect(queryByRole("button", { name: "最大化" })).toBeNull();
    expect(queryByRole("button", { name: "关闭窗口" })).toBeNull();
  });

  it("drops the macOS traffic-light inset in native fullscreen", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    );
    windowApi.isFullscreen.mockResolvedValue(true);
    const { findByText, container, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");

    const brandRow = getByRole("heading", { name: "Litera" }).parentElement;
    await waitFor(() => {
      expect(brandRow?.className).not.toContain("pl-[84px]");
    });

    getByRole("button", { name: "切换侧边栏" }).click();
    const header = container.querySelector("header");
    await waitFor(() => {
      expect(header?.closest(".rounded-xl")).toBeNull();
      expect(header?.className).not.toContain("pl-[84px]");
      expect(header?.className).toContain("px-4");
    });
  });

  it("shows continue reading as resume tiles and hides it while searching", async () => {
    localStorage.setItem(LIBRARY_SORT_KEY, "title");
    const opened: BookRecord = {
      ...book,
      readingStatus: "reading",
      lastOpenedAt: "2026-04-01T00:00:00+00:00",
      lastFraction: 0.42,
    };
    setupInvoke({ list_books: () => [opened] });
    const onOpenBook = vi.fn();
    const { findByText, getByPlaceholderText, queryByText } = render(
      <LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />,
    );
    const heading = await findByText("继续阅读");
    const recents = heading.closest("section") as HTMLElement;
    expect(within(recents).getByText("42%")).toBeTruthy();
    within(recents).getByLabelText("Stored Title").click();
    expect(onOpenBook).toHaveBeenCalledWith("book-1");

    fireEvent.change(getByPlaceholderText("搜索书名、作者、系列…"), {
      target: { value: "Stored" },
    });
    await waitFor(() => {
      expect(queryByText("继续阅读")).toBeNull();
    });
  });

  it("shows continue reading even when the shelf is already newest-opened first", async () => {
    const opened: BookRecord = {
      ...book,
      readingStatus: "reading",
      lastOpenedAt: "2026-04-01T00:00:00+00:00",
    };
    setupInvoke({ list_books: () => [opened] });
    const { findByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    // Default sort: Recently opened, newest first.
    expect(await findByText("继续阅读")).toBeTruthy();
  });

  it("hides continue reading in select mode", async () => {
    localStorage.setItem(LIBRARY_SORT_KEY, "title");
    setupInvoke({
      list_books: () => [
        { ...book, readingStatus: "reading", lastOpenedAt: "2026-04-01T00:00:00+00:00" },
      ],
    });
    const { findByText, getByRole, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("继续阅读");
    ctrlClick(within(mainShelf()).getByLabelText("Stored Title"));
    await findByText("已选 1");
    expect(queryByText("继续阅读")).toBeNull();
  });

  it("keeps a right-click menu on continue reading cards", async () => {
    const opened: BookRecord = {
      ...book,
      readingStatus: "reading",
      lastOpenedAt: "2026-04-01T00:00:00+00:00",
    };
    localStorage.setItem(LIBRARY_SORT_KEY, "title");
    setupInvoke({ list_books: () => [opened] });
    const onOpenBook = vi.fn();
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />,
    );
    const heading = await findByText("继续阅读");
    const recents = heading.closest("section") as HTMLElement;
    fireEvent.contextMenu(within(recents).getByLabelText("Stored Title"));
    (await waitFor(() => getByRole("menuitem", { name: "打开" }))).click();
    expect(onOpenBook).toHaveBeenCalledWith("book-1");
  });

  it("keeps a right-click menu on the smaller continue reading covers", async () => {
    const latest: BookRecord = {
      ...book,
      id: "latest",
      title: "Latest Book",
      readingStatus: "reading",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };
    const earlier: BookRecord = {
      ...book,
      id: "earlier",
      title: "Earlier Book",
      readingStatus: "reading",
      lastOpenedAt: "2026-01-01T00:00:00+00:00",
    };
    localStorage.setItem(LIBRARY_SORT_KEY, "title");
    setupInvoke({ list_books: () => [latest, earlier] });
    const onOpenBook = vi.fn();
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />,
    );
    const heading = await findByText("继续阅读");
    const recents = heading.closest("section") as HTMLElement;
    fireEvent.contextMenu(within(recents).getByRole("button", { name: "Earlier Book" }));
    (await waitFor(() => getByRole("menuitem", { name: "打开" }))).click();
    expect(onOpenBook).toHaveBeenCalledWith("earlier");
  });

  it("keeps the last read book in the continue reading card while another cover is hovered", async () => {
    const latest: BookRecord = {
      ...book,
      id: "latest",
      title: "Latest Book",
      readingStatus: "reading",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };
    const earlier: BookRecord = {
      ...book,
      id: "earlier",
      title: "Earlier Book",
      readingStatus: "reading",
      lastOpenedAt: "2026-01-01T00:00:00+00:00",
    };
    setupInvoke({ list_books: () => [latest, earlier] });
    const onOpenBook = vi.fn();
    const { findByText } = render(
      <LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />,
    );
    const heading = await findByText("继续阅读");
    const recents = heading.closest("section") as HTMLElement;
    const other = within(recents).getByRole("button", { name: "Earlier Book" });
    fireEvent.pointerEnter(other);
    fireEvent.focus(other);
    within(recents).getByRole("button", { name: "继续" }).click();
    expect(onOpenBook).toHaveBeenCalledWith("latest");
  });

  it("reorders the main list when sort changes without moving continue reading", async () => {
    const alpha: BookRecord = {
      ...book,
      id: "a",
      title: "Alpha",
      readingStatus: "reading",
      lastOpenedAt: "2026-01-01T00:00:00+00:00",
    };
    const zeta: BookRecord = {
      ...book,
      id: "z",
      title: "Zeta",
      readingStatus: "reading",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };
    localStorage.setItem(LIBRARY_SORT_KEY, "imported");
    setupInvoke({ list_books: () => [zeta, alpha] });
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    const heading = await findByText("继续阅读");
    const recents = heading.closest("section") as HTMLElement;
    expect(within(recents).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
      "Zeta",
      "Alpha",
    ]);

    await pickSortItem("书名");
    await waitFor(() => {
      expect(localStorage.getItem(LIBRARY_SORT_KEY)).toBe("title");
      expect(within(mainShelf()).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
        "Alpha",
        "Zeta",
      ]);
    });
    expect(within(recents).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
      "Zeta",
      "Alpha",
    ]);
  });

  it("reverses the main list when the sort direction toggles", async () => {
    const alpha: BookRecord = {
      ...book,
      id: "a",
      title: "Alpha",
      readingStatus: "reading",
      lastOpenedAt: "2026-01-01T00:00:00+00:00",
    };
    const zeta: BookRecord = {
      ...book,
      id: "z",
      title: "Zeta",
      readingStatus: "reading",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };
    setupInvoke({ list_books: () => [zeta, alpha] });
    const { findAllByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    // Zeta shows in both Continue reading and the shelf.
    await findAllByText("Zeta");
    // "Recently opened" starts newest-first.
    expect(within(mainShelf()).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
      "Zeta",
      "Alpha",
    ]);

    await pickSortItem("升序");
    await waitFor(() => {
      expect(localStorage.getItem(LIBRARY_SORT_ORDER_KEY)).toBe("asc");
      expect(within(mainShelf()).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
        "Alpha",
        "Zeta",
      ]);
    });

    await pickSortItem("降序");
    await waitFor(() => {
      expect(localStorage.getItem(LIBRARY_SORT_ORDER_KEY)).toBe("desc");
      expect(within(mainShelf()).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
        "Zeta",
        "Alpha",
      ]);
    });
  });

  it("resets the direction to the new key's natural order when the sort key changes", async () => {
    const alpha: BookRecord = {
      ...book,
      id: "a",
      title: "Alpha",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };
    const zeta: BookRecord = {
      ...book,
      id: "z",
      title: "Zeta",
      lastOpenedAt: "2026-01-01T00:00:00+00:00",
    };
    setupInvoke({ list_books: () => [zeta, alpha] });
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Zeta");

    // Flip "recent" to ascending (oldest opened first), then switch to Title.
    await pickSortItem("升序");
    await waitFor(() => {
      expect(within(mainShelf()).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
        "Zeta",
        "Alpha",
      ]);
    });
    await pickSortItem("书名");
    await waitFor(() => {
      // Title's natural direction is ascending, not the carried-over "asc".
      expect(localStorage.getItem(LIBRARY_SORT_ORDER_KEY)).toBe("asc");
      expect(within(mainShelf()).getAllByLabelText(/^(Alpha|Zeta)$/).map((el) => el.getAttribute("aria-label"))).toEqual([
        "Alpha",
        "Zeta",
      ]);
    });
  });

  it("switches to list view and persists the choice", async () => {
    const opened: BookRecord = {
      ...book,
      lastOpenedAt: "2026-04-01T12:00:00+00:00",
      lastFraction: 0.5,
    };
    setupInvoke({ list_books: () => [opened] });
    const { findAllByText, findByText, getAllByRole, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findAllByText("Stored Title");
    getByRole("button", { name: "列表视图" }).click();
    expect(localStorage.getItem(LIBRARY_VIEW_KEY)).toBe("list");
    expect(
      await findByText(formatLibraryTimestamp(opened.lastOpenedAt!, "zh-CN")),
    ).toBeTruthy();
    expect(getAllByRole("button", { name: "更多操作" })).toHaveLength(1);
  });

  it("shows the series column in list view", async () => {
    setupInvoke({ list_books: () => [{ ...book, series: "Saga · 1" }] });
    const { findAllByText, findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findAllByText("Stored Title");
    getByRole("button", { name: "列表视图" }).click();
    expect(await findByText("Saga · 1")).toBeTruthy();
  });

  it("reserves the not-downloaded column on every list row when any row needs it", async () => {
    setupInvoke({
      list_books: () => [
        book,
        { ...book, id: "remote", title: "Remote Title", cached: false },
      ],
    });
    const { container, findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Remote Title");
    getByRole("button", { name: "列表视图" }).click();
    await waitFor(() => {
      expect(container.querySelectorAll("[data-cache-cell]")).toHaveLength(2);
    });
  });

  it("omits the not-downloaded column when every row is downloaded", async () => {
    const { container, findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "列表视图" }).click();
    await findByText("从未打开");
    expect(container.querySelectorAll("[data-cache-cell]")).toHaveLength(0);
  });

  describe("list view", () => {
    const alpha: BookRecord = {
      ...book,
      id: "a",
      title: "Alpha",
      lastOpenedAt: "2026-01-01T00:00:00+00:00",
    };
    const mid: BookRecord = {
      ...book,
      id: "m",
      title: "Middle",
      lastOpenedAt: "2026-03-01T00:00:00+00:00",
    };
    const zeta: BookRecord = {
      ...book,
      id: "z",
      title: "Zeta",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };

    /** Row titles in shelf order. */
    function rowTitles(): string[] {
      return Array.from(mainShelf().querySelectorAll("[data-row-main]")).map(
        (el) => el.querySelector(".block.truncate")?.textContent ?? "",
      );
    }

    function rowMain(title: string): HTMLElement {
      const found = Array.from(
        mainShelf().querySelectorAll<HTMLElement>("[data-row-main]"),
      ).find((el) => el.textContent?.includes(title));
      if (!found) throw new Error(`no row ${title}`);
      return found;
    }

    async function renderList(onOpenBook = vi.fn()) {
      localStorage.setItem(LIBRARY_VIEW_KEY, "list");
      setupInvoke({ list_books: () => [zeta, alpha, mid] });
      const utils = render(<LibraryView onOpenBook={onOpenBook} onOpenSettings={() => {}} />);
      await waitFor(() => expect(rowTitles()).toHaveLength(3));
      return utils;
    }

    function headerButton(key: string): HTMLElement {
      return mainShelf().querySelector(`[data-sort-column="${key}"]`) as HTMLElement;
    }

    it("sorts by a header column and flips the active column's direction", async () => {
      await renderList();
      expect(rowTitles()).toEqual(["Zeta", "Middle", "Alpha"]);

      fireEvent.click(headerButton("title"));
      await waitFor(() => expect(rowTitles()).toEqual(["Alpha", "Middle", "Zeta"]));
      expect(localStorage.getItem(LIBRARY_SORT_KEY)).toBe("title");
      expect(localStorage.getItem(LIBRARY_SORT_ORDER_KEY)).toBe("asc");

      fireEvent.click(headerButton("title"));
      await waitFor(() => expect(rowTitles()).toEqual(["Zeta", "Middle", "Alpha"]));
      expect(localStorage.getItem(LIBRARY_SORT_ORDER_KEY)).toBe("desc");
    });

    it("moves focus between rows with the arrow keys, Home and End", async () => {
      await renderList();
      const first = rowMain("Zeta");
      first.focus();
      fireEvent.keyDown(first, { key: "ArrowDown" });
      expect(document.activeElement).toBe(rowMain("Middle"));
      fireEvent.keyDown(document.activeElement!, { key: "End" });
      expect(document.activeElement).toBe(rowMain("Alpha"));
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(rowMain("Alpha"));
      fireEvent.keyDown(document.activeElement!, { key: "Home" });
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: "ArrowUp" });
      expect(document.activeElement).toBe(first);
    });

    it("starts a selection with Space instead of opening the book", async () => {
      const onOpenBook = vi.fn();
      const { findByText } = await renderList(onOpenBook);
      const row = rowMain("Middle");
      fireEvent.keyDown(row, { key: " " });
      fireEvent.keyUp(row, { key: " " });
      expect(await findByText("已选 1")).toBeTruthy();
      expect(onOpenBook).not.toHaveBeenCalled();
    });

    it("selects the run from the last clicked row with Shift-click", async () => {
      const { findByText } = await renderList();
      ctrlClick(rowMain("Zeta"));
      expect(await findByText("已选 1")).toBeTruthy();
      fireEvent.click(rowMain("Alpha"), { shiftKey: true });
      expect(await findByText("已选 3")).toBeTruthy();
    });
  });

  it("does not flash the empty state before the library loads", async () => {
    let resolveBooks: (books: BookRecord[]) => void = () => {};
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_books") {
        return new Promise<BookRecord[]>((resolve) => {
          resolveBooks = resolve;
        });
      }
      if (cmd === "list_trashed_books") return Promise.resolve([]);
      return Promise.resolve(undefined);
    });
    const { findByText, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    expect(queryByText("还没有书籍")).toBeNull();
    await act(async () => {
      resolveBooks([]);
    });
    expect(await findByText("还没有书籍")).toBeTruthy();
  });

  it("does not claim the library is empty when loading fails", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_books") return Promise.reject("disk on fire");
      if (cmd === "list_trashed_books") return Promise.resolve([]);
      return Promise.resolve(undefined);
    });
    const { findByRole, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    expect((await findByRole("alert")).textContent).toContain("disk on fire");
    expect(queryByText("还没有书籍")).toBeNull();
  });

  it("floats a dismissible notice over the shelf when a refresh fails", async () => {
    let listCalls = 0;
    setupInvoke({
      list_books: () => {
        listCalls += 1;
        if (listCalls > 1) throw "disk on fire";
        return [book];
      },
      import_book: () => [],
    });
    const { findByText, findByRole, getByRole, queryByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    getByRole("button", { name: "导入书籍" }).click();

    const notice = await findByRole("alert");
    expect(notice.textContent).toContain("disk on fire");
    // Over the page, not in its flow: the shelf must not move when it appears.
    expect(notice.closest(".fixed")).not.toBeNull();
    expect(getByRole("button", { name: /Stored Title/ })).toBeTruthy();

    within(notice).getByRole("button", { name: "关闭" }).click();
    await waitFor(() => expect(queryByRole("alert")).toBeNull());
  });

  it("saves details without coverBytes when no new cover is chosen", async () => {
    const updated = { ...book, title: "New Title", author: "New Author" };
    setupInvoke({
      list_books: () => [book],
      update_book_metadata: () => updated,
    });
    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.pointerDown(getByRole("button", { name: "更多操作" }));
    (await waitFor(() => getByRole("menuitem", { name: "详情" }))).click();
    expect(await findByText("书籍详情")).toBeTruthy();

    fireEvent.change(getByLabelText("书名"), { target: { value: "New Title" } });
    fireEvent.change(getByLabelText("作者"), { target: { value: "New Author" } });
    getByRole("button", { name: "保存" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_book_metadata", {
        bookId: "book-1",
        title: "New Title",
        author: "New Author",
        description: "",
        publisher: "",
        language: "",
        series: "",
      });
    });
    expect(await findByText("New Title")).toBeTruthy();
  });

  it("saves extra details fields", async () => {
    const withExtra: BookRecord = {
      ...book,
      description: "Old blurb",
      publisher: "Old pub",
      language: "en",
      series: "Old series",
    };
    const updated = {
      ...withExtra,
      description: "New blurb",
      publisher: "New pub",
      language: "zh",
      series: "New series",
    };
    setupInvoke({
      list_books: () => [withExtra],
      update_book_metadata: () => updated,
    });
    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.pointerDown(getByRole("button", { name: "更多操作" }));
    (await waitFor(() => getByRole("menuitem", { name: "详情" }))).click();
    expect(await findByText("书籍详情")).toBeTruthy();

    fireEvent.change(getByLabelText("简介"), { target: { value: "New blurb" } });
    fireEvent.change(getByLabelText("出版社"), { target: { value: "New pub" } });
    fireEvent.change(getByLabelText("语言"), { target: { value: "zh" } });
    fireEvent.change(getByLabelText("系列"), { target: { value: "New series" } });
    getByRole("button", { name: "保存" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_book_metadata", {
        bookId: "book-1",
        title: "Stored Title",
        author: "Author",
        description: "New blurb",
        publisher: "New pub",
        language: "zh",
        series: "New series",
      });
    });
  });

  it("does not autofocus or select the title when opening details", async () => {
    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.pointerDown(getByRole("button", { name: "更多操作" }));
    (await waitFor(() => getByRole("menuitem", { name: "详情" }))).click();
    await findByText("书籍详情");
    const titleInput = getByLabelText("书名") as HTMLInputElement;
    expect(document.activeElement).not.toBe(titleInput);
    expect(
      titleInput.selectionStart === 0 && titleInput.selectionEnd === titleInput.value.length,
    ).toBe(false);
  });

  it("sends coverBytes and cache-busts the cover after a replace", async () => {
    URL.createObjectURL = vi.fn(() => "blob:cover-preview");
    URL.revokeObjectURL = vi.fn();
    const withCover: BookRecord = { ...book, coverPath: "/tmp/cover.jpg" };
    setupInvoke({
      list_books: () => [withCover],
      update_book_metadata: () => withCover,
    });
    const { findByText, getByRole, getByAltText, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.pointerDown(getByRole("button", { name: "更多操作" }));
    (await waitFor(() => getByRole("menuitem", { name: "详情" }))).click();
    expect(await findByText("书籍详情")).toBeTruthy();

    const file = new File([new Uint8Array([1, 2, 3, 4])], "cover.png", {
      type: "image/png",
    });
    const input = document.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });
    getByRole("button", { name: "保存" }).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "update_book_metadata",
        expect.objectContaining({
          bookId: "book-1",
          title: "Stored Title",
          author: "Author",
          coverBytes: [1, 2, 3, 4],
        }),
      );
      expect(queryByText("书籍详情")).toBeNull();
      expect(getByAltText("Stored Title").getAttribute("src")).toMatch(
        /\/tmp\/cover\.jpg\?v=\d+/,
      );
    });
  });

  it("does not save details when the title is cleared", async () => {
    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.pointerDown(getByRole("button", { name: "更多操作" }));
    (await waitFor(() => getByRole("menuitem", { name: "详情" }))).click();
    await findByText("书籍详情");
    fireEvent.change(getByLabelText("书名"), { target: { value: "   " } });
    expect(getByRole("button", { name: "保存" })).toHaveProperty("disabled", true);
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "update_book_metadata")).toBe(
      false,
    );
  });

  it("discards details edits on cancel", async () => {
    const { findByText, getByRole, getByLabelText, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    fireEvent.pointerDown(getByRole("button", { name: "更多操作" }));
    (await waitFor(() => getByRole("menuitem", { name: "详情" }))).click();
    await findByText("书籍详情");
    fireEvent.change(getByLabelText("书名"), { target: { value: "Other" } });
    getByRole("button", { name: "取消" }).click();
    await waitFor(() => {
      expect(queryByText("书籍详情")).toBeNull();
    });
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "update_book_metadata")).toBe(
      false,
    );
    expect(await findByText("Stored Title")).toBeTruthy();
  });

  it("hides card menus in select mode", async () => {
    const { findByText, getByRole, queryByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    expect(getByRole("button", { name: "更多操作" })).toBeTruthy();
    ctrlClick(getByLabelText("Stored Title"));
    expect(await findByText("已选 1")).toBeTruthy();
    expect(queryByRole("button", { name: "更多操作" })).toBeNull();
  });
});

describe("LibraryView — synced covers on demand", () => {
  beforeEach(() => {
    setLocale("en");
  });

  it("downloads covers for uncached synced books once, then refreshes", async () => {
    const uncached: BookRecord = {
      ...book,
      id: "remote-1",
      title: "Remote Book",
      cached: false,
    };
    const coversFetched = vi.fn(() => true);
    const listCalls = vi.fn(() => [uncached]);
    setupInvoke({
      list_books: () => listCalls(),
      sync_ensure_cover: () => {
        coversFetched();
        return true;
      },
    });

    const { findByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );

    // The uncached book renders with its "not downloaded" mark.
    expect(await findByRole("img", { name: "Not downloaded" })).toBeTruthy();
    await waitFor(() => {
      expect(coversFetched).toHaveBeenCalledTimes(1);
    });
    // The refresh after the cover download re-lists the books.
    await waitFor(() => {
      expect(listCalls.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("refreshes the shelf when a sync pass lands", async () => {
    const listCalls = vi.fn(() => [book]);
    setupInvoke({
      list_books: () => listCalls(),
    });
    const { findByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await waitFor(() => {
      expect(listCalls.mock.calls.length).toBeGreaterThanOrEqual(1);
    });

    const syncedBook: BookRecord = {
      ...book,
      id: "remote-1",
      title: "Synced In Book",
      cached: false,
    };
    listCalls.mockReturnValue([book, syncedBook]);

    window.dispatchEvent(new CustomEvent("litera:sync-applied"));

    expect(await findByText("Synced In Book")).toBeTruthy();
  });

  it("requests a missing cover for a cached book", async () => {
    // A legacy book's cover can reach the Sync Backend after its EPUB came down.
    const coversFetched = vi.fn(() => false);
    setupInvoke({
      list_books: () => [{ ...book, cached: true }],
      sync_ensure_cover: () => coversFetched(),
    });

    render(<LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />);

    await waitFor(() => {
      expect(coversFetched).toHaveBeenCalledTimes(1);
    });
  });

  it("does not request covers for books that have one", async () => {
    setupInvoke({
      list_books: () => [{ ...book, cached: true, coverPath: "/tmp/cover.jpg" }],
    });

    render(<LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />);

    await waitFor(() => {
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === "list_books")).toBe(true);
    });
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "sync_ensure_cover")).toBe(false);
  });
});

describe("LibraryView — trash", () => {
  const trashedBook: TrashEntry = {
    entryId: "book-1-abc123",
    bookId: "book-1",
    title: "Deleted Book",
    author: "Author",
    coverPath: "",
    deletedAt: "2026-01-01T00:00:00+00:00",
    origin: "local",
    sizeBytes: 2048,
    hasSessions: true,
    restorable: true,
  };

  it("keeps the trash entry in place and opens the empty state when the trash is empty", async () => {
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );

    await findByText("Stored Title");

    const entry = getByRole("button", { name: "最近删除" });
    expect(entry.getAttribute("data-trash-count")).toBe("0");
    entry.click();
    expect(await findByText("没有可恢复的书")).toBeTruthy();
  });

  it("lists a trashed book and restores it", async () => {
    setupInvoke({ list_trashed_books: () => [trashedBook] });
    const { findByRole, findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );

    fireEvent.click(await findByRole("button", { name: "最近删除" }));
    expect(await findByText("Deleted Book")).toBeTruthy();
    expect(await findByText(/含会话/)).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "恢复" }));
    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(
          ([cmd, args]) =>
            cmd === "restore_trashed_book" &&
            (args as { entryId?: string }).entryId === trashedBook.entryId,
        ),
      ).toBe(true);
    });
  });

  it("lists a sync-origin entry without offering Restore", async () => {
    setupInvoke({
      list_trashed_books: () => [
        { ...trashedBook, origin: "sync" as const, restorable: false },
      ],
    });
    const { findByRole, findByText, queryByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );

    fireEvent.click(await findByRole("button", { name: "最近删除" }));
    expect(await findByText("Deleted Book")).toBeTruthy();
    expect(await findByText("在另一台设备上删除，无法在这里恢复")).toBeTruthy();
    expect(queryByRole("button", { name: "恢复" })).toBeNull();
  });

  it("confirms before permanently deleting a trash entry", async () => {
    setupInvoke({ list_trashed_books: () => [trashedBook] });
    const { findByRole, findByText, getAllByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );

    fireEvent.click(await findByRole("button", { name: "最近删除" }));
    expect(await findByText("Deleted Book")).toBeTruthy();

    fireEvent.click(getAllByRole("button", { name: "永久删除" })[0]);
    expect(await findByText("永久删除「Deleted Book」？")).toBeTruthy();
    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === "purge_trashed_book"),
    ).toBe(false);

    const confirmButtons = getAllByRole("button", { name: "永久删除" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(([cmd]) => cmd === "purge_trashed_book"),
      ).toBe(true);
    });
  });
});

describe("LibraryView — curation", () => {
  it("stars a book from its card without opening it", async () => {
    setupInvoke({
      update_book_curation: () => ({ ...book, starred: true }),
    });
    const { findAllByText, getAllByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findAllByText("Stored Title");

    fireEvent.click(getAllByRole("button", { name: "加星标" })[0]);

    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(
          ([cmd, args]) =>
            cmd === "update_book_curation" &&
            (args as { bookId?: string }).bookId === "book-1" &&
            (args as { starred?: boolean }).starred === true,
        ),
      ).toBe(true);
    });
  });

  it("narrows the shelf by reading status", async () => {
    const reading: BookRecord = {
      ...book,
      id: "reading",
      title: "Reading Book",
      readingStatus: "reading",
    };
    const finished: BookRecord = {
      ...book,
      id: "finished",
      title: "Finished Book",
      readingStatus: "finished",
    };
    setupInvoke({ list_books: () => [reading, finished] });
    const { findByText, getByRole, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Reading Book");

    getByRole("button", { name: /^已读/ }).click();

    await waitFor(() => {
      expect(queryByText("Reading Book")).toBeNull();
    });
    expect(queryByText("Finished Book")).toBeTruthy();
  });

  it("names a persisted status filter on an empty result and clears it", async () => {
    localStorage.setItem(LIBRARY_STATUS_FILTER_KEY, "finished");
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    expect(await findByText("「已读」中没有匹配的书籍")).toBeTruthy();

    getByRole("button", { name: "清除筛选" }).click();

    expect(await findByText("Stored Title")).toBeTruthy();
    expect(localStorage.getItem(LIBRARY_STATUS_FILTER_KEY)).toBe("all");
  });

  it("clears the search from an empty result", async () => {
    const { findByText, getByPlaceholderText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const search = getByPlaceholderText("搜索书名、作者、系列…") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "nothing like this" } });
    expect(await findByText("没有匹配的书籍")).toBeTruthy();

    getByRole("button", { name: "清除筛选" }).click();

    expect(await findByText("Stored Title")).toBeTruthy();
    expect(search.value).toBe("");
  });

  it("lists only books being read in Continue reading, narrowed by the status filter", async () => {
    localStorage.setItem(LIBRARY_SORT_KEY, "title");
    const openedReading: BookRecord = {
      ...book,
      id: "opened-reading",
      title: "Opened Reading",
      readingStatus: "reading",
      lastOpenedAt: "2026-06-01T00:00:00+00:00",
    };
    const openedUnread: BookRecord = {
      ...book,
      id: "opened-unread",
      title: "Opened Unread",
      readingStatus: "unread",
      lastOpenedAt: "2026-05-01T00:00:00+00:00",
    };
    const openedFinished: BookRecord = {
      ...book,
      id: "opened-finished",
      title: "Opened Finished",
      readingStatus: "finished",
      lastOpenedAt: "2026-07-01T00:00:00+00:00",
    };
    setupInvoke({ list_books: () => [openedReading, openedUnread, openedFinished] });
    const { findByText, getByRole, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    const recentsSection = (await findByText("继续阅读")).closest(
      "section",
    ) as HTMLElement;
    expect(
      within(recentsSection).getAllByLabelText(/^Opened/).map((el) => el.getAttribute("aria-label")),
    ).toEqual(["Opened Reading"]);

    getByRole("button", { name: /^未读/ }).click();

    await waitFor(() => {
      expect(queryByText("继续阅读")).toBeNull();
    });
  });

  it("sets a reading status from the card's status menu", async () => {
    setupInvoke({
      update_book_curation: () => ({ ...book, readingStatus: "paused" }),
    });
    const { findAllByText, getAllByRole, findByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findAllByText("Stored Title");

    fireEvent.pointerDown(getAllByRole("button", { name: "阅读状态: 未读" })[0]);
    (await findByRole("menuitem", { name: "搁置" })).click();

    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(
          ([cmd, args]) =>
            cmd === "update_book_curation" &&
            (args as { readingStatus?: string }).readingStatus === "paused" &&
            (args as { starred?: unknown }).starred === null,
        ),
      ).toBe(true);
    });
  });

  it("offers the four statuses and no way to unset one", async () => {
    setupInvoke({ list_books: () => [{ ...book, readingStatus: "reading" }] });
    const { findAllByText, getAllByRole, findAllByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findAllByText("Stored Title");

    fireEvent.pointerDown(getAllByRole("button", { name: "阅读状态: 在读" })[0]);
    const items = await findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["未读", "在读", "搁置", "已读"]);
  });

  it("shows an On hold tab with its count", async () => {
    setupInvoke({
      list_books: () => [
        { ...book, readingStatus: "paused" },
        { ...book, id: "book-2", title: "Other", readingStatus: "reading" },
      ],
    });
    const { findAllByText, getByRole, queryByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findAllByText("Stored Title");

    const tab = getByRole("button", { name: /^搁置/ });
    expect(tab.textContent).toContain("1");
    tab.click();
    await waitFor(() => {
      expect(queryByText("Other")).toBeNull();
    });
  });
});

describe("LibraryView — shelf toolbar and selection", () => {
  const second: BookRecord = {
    ...book,
    id: "book-2",
    title: "Second Book",
    readingStatus: "reading",
    starred: true,
  };

  it("shows status tab counts over the current search result", async () => {
    setupInvoke({ list_books: () => [book, second] });
    const { findByText, getByPlaceholderText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Second Book");
    expect(getByRole("button", { name: /^全部\s*2$/ }).getAttribute("aria-current")).toBe("page");
    expect(getByRole("button", { name: /^在读\s*1$/ })).toBeTruthy();
    expect(getByRole("button", { name: /^星标\s*1$/ })).toBeTruthy();

    fireEvent.change(getByPlaceholderText("搜索书名、作者、系列…"), {
      target: { value: "Stored" },
    });
    await waitFor(() => {
      expect(getByRole("button", { name: /^全部\s*1$/ })).toBeTruthy();
    });
    expect(getByRole("button", { name: /^在读\s*0$/ })).toBeTruthy();
  });

  it("keeps the titlebar unchanged in select mode", async () => {
    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    ctrlClick(getByLabelText("Stored Title"));
    await findByText("已选 1");
    expect(getByRole("button", { name: "导入书籍" })).toBeTruthy();
    expect(getByRole("button", { name: "设置" })).toBeTruthy();
  });

  it("enters select mode from a book's menu with that book selected", async () => {
    setupInvoke({ list_books: () => [book, second] });
    const { findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Second Book");
    fireEvent.contextMenu(getByLabelText("Second Book"));
    (await waitFor(() => getByRole("menuitem", { name: "选择" }))).click();
    expect(await findByText("已选 1")).toBeTruthy();
    expect(getByLabelText("Second Book").getAttribute("aria-pressed")).toBe("true");
  });

  it("stars every selected book unless all are starred, and keeps the selection", async () => {
    const updates: unknown[] = [];
    setupInvoke({
      list_books: () => [book, second],
      update_book_curation: (args) => {
        updates.push(args);
        const { bookId, starred } = args as { bookId: string; starred: boolean };
        const source = bookId === book.id ? book : second;
        return { ...source, starred };
      },
    });
    const { findByRole, findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Second Book");
    ctrlClick(getByLabelText("Stored Title"));
    (await findByRole("button", { name: "全选" })).click();
    expect(await findByText("已选 2")).toBeTruthy();

    getByRole("button", { name: "加星标" }).click();
    await waitFor(() => {
      expect(updates).toEqual([
        { bookId: "book-1", readingStatus: null, starred: true },
        { bookId: "book-2", readingStatus: null, starred: true },
      ]);
    });
    // Everything is starred now, so the same button unstars.
    expect(await findByText("取消星标")).toBeTruthy();
    expect(getByLabelText("Stored Title").getAttribute("aria-pressed")).toBe("true");
    expect(getByRole("button", { name: "全选" })).toBeTruthy();
  });

  it("marks every selected book with one reading status, leaving stars alone", async () => {
    setupInvoke({
      list_books: () => [book, second],
      update_book_curation: (args) => {
        const { bookId } = args as { bookId: string };
        return { ...(bookId === book.id ? book : second), readingStatus: "finished" };
      },
    });
    const { findByRole, findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Second Book");
    ctrlClick(getByLabelText("Stored Title"));
    (await findByRole("button", { name: "全选" })).click();
    await findByText("已选 2");

    fireEvent.pointerDown(getByRole("button", { name: "标记为" }));
    (await waitFor(() => getByRole("menuitem", { name: "已读" }))).click();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_book_curation", {
        bookId: "book-1",
        readingStatus: "finished",
        starred: null,
      });
      expect(invokeMock).toHaveBeenCalledWith("update_book_curation", {
        bookId: "book-2",
        readingStatus: "finished",
        starred: null,
      });
    });
  });

  it("reports batch failures in one notice naming the books", async () => {
    setupInvoke({
      list_books: () => [book, second],
      update_book_curation: () => {
        throw new Error("nope");
      },
    });
    const { findByRole, findByText, getByRole, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Second Book");
    ctrlClick(getByLabelText("Stored Title"));
    (await findByRole("button", { name: "全选" })).click();
    await findByText("已选 2");
    getByRole("button", { name: "加星标" }).click();
    expect(
      await findByText("以下书籍更新失败：Stored Title、Second Book"),
    ).toBeTruthy();
  });

  it("selects all with Ctrl+A and leaves select mode with Escape", async () => {
    setupInvoke({ list_books: () => [book, second] });
    const { findByText, getByRole, queryByText, getByLabelText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Second Book");
    ctrlClick(getByLabelText("Stored Title"));
    await findByText("已选 1");

    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(await findByText("已选 2")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(queryByText("已选 2")).toBeNull();
    });
    expect(document.querySelector("[data-sort-order]")).toBeTruthy();
  });

  it("focuses search with Ctrl+F, and Escape or the clear button empties it", async () => {
    const { findByText, getByPlaceholderText, getByRole, queryByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const search = getByPlaceholderText("搜索书名、作者、系列…") as HTMLInputElement;
    expect(queryByRole("button", { name: "清除搜索" })).toBeNull();

    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(search);

    fireEvent.change(search, { target: { value: "abc" } });
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(search.value).toBe(""));

    fireEvent.change(search, { target: { value: "abc" } });
    getByRole("button", { name: "清除搜索" }).click();
    await waitFor(() => expect(search.value).toBe(""));
  });
});

describe("LibraryView — sidebar layout", () => {
  it("keeps the sidebar and Trash reachable when the Library is empty", async () => {
    setupInvoke({ list_books: () => [] });
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("还没有书籍");
    getByRole("button", { name: "最近删除" }).click();
    expect(await findByText("没有可恢复的书")).toBeTruthy();
  });

  it("shows nothing for a zero count but still names it", async () => {
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const starred = getByRole("button", { name: /^星标\s*0$/ });
    expect(starred.textContent).not.toContain("·");
    expect(starred.querySelector(".sr-only")?.textContent).toBe("0");
  });

  it("collapses the sidebar and remembers it", async () => {
    const { findByText, getByRole, queryByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const toggle = getByRole("button", { name: "切换侧边栏" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    toggle.click();
    await waitFor(() => {
      expect(queryByRole("navigation", { name: "筛选" })).toBeNull();
    });
    expect(localStorage.getItem(LIBRARY_SIDEBAR_COLLAPSED_KEY)).toBe("1");
  });

  it("drags the handle to resize the sidebar and remembers the width", async () => {
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const sidebar = getByRole("navigation", { name: "筛选" }).closest("aside") as HTMLElement;
    const handle = getByRole("separator", { name: "调整侧边栏宽度" });
    expect(sidebar.style.width).toBe("208px");

    fireEvent.pointerDown(handle, { clientX: 208, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 280, button: 0 });
    await waitFor(() => expect(sidebar.style.width).toBe("280px"));
    expect(localStorage.getItem(LIBRARY_SIDEBAR_WIDTH_KEY)).toBeNull();
    expect(handle.style.left).toBe("277px");

    fireEvent.pointerUp(handle, { clientX: 280, button: 0 });
    expect(localStorage.getItem(LIBRARY_SIDEBAR_WIDTH_KEY)).toBe("280");
  });

  it("restores a saved width and clamps while dragging", async () => {
    localStorage.setItem(LIBRARY_SIDEBAR_WIDTH_KEY, "300");
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const sidebar = getByRole("navigation", { name: "筛选" }).closest("aside") as HTMLElement;
    const handle = getByRole("separator", { name: "调整侧边栏宽度" });
    expect(sidebar.style.width).toBe("300px");

    fireEvent.pointerDown(handle, { clientX: 300, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 5000, button: 0 });
    await waitFor(() => expect(sidebar.style.width).toBe("360px"));
    fireEvent.pointerUp(handle, { clientX: -5000, button: 0 });
    await waitFor(() => expect(sidebar.style.width).toBe("160px"));
    expect(localStorage.getItem(LIBRARY_SIDEBAR_WIDTH_KEY)).toBe("160");
  });

  it("restores the starting width when a drag is cancelled", async () => {
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Stored Title");
    const sidebar = getByRole("navigation", { name: "筛选" }).closest("aside") as HTMLElement;
    const handle = getByRole("separator", { name: "调整侧边栏宽度" });

    fireEvent.pointerDown(handle, { clientX: 208, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 300, button: 0 });
    await waitFor(() => expect(sidebar.style.width).toBe("300px"));
    fireEvent.pointerCancel(handle);
    await waitFor(() => expect(sidebar.style.width).toBe("208px"));
    expect(localStorage.getItem(LIBRARY_SIDEBAR_WIDTH_KEY)).toBeNull();
  });

  it("names the filter and its count in the shelf header", async () => {
    setupInvoke({
      list_books: () => [
        book,
        { ...book, id: "book-2", title: "Other", readingStatus: "reading" },
      ],
    });
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Other");
    expect(getByRole("heading", { level: 2, name: /^全部\s*2$/ })).toBeTruthy();
    getByRole("button", { name: /^在读/ }).click();
    await waitFor(() => {
      expect(getByRole("heading", { level: 2, name: /^在读\s*1$/ })).toBeTruthy();
    });
  });

  it("keeps the status chip for Paused and quiets it for Reading", async () => {
    setupInvoke({
      list_books: () => [
        { ...book, readingStatus: "paused" },
        { ...book, id: "book-2", title: "Other", readingStatus: "reading" },
      ],
    });
    const { findByText, getByRole } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    await findByText("Other");
    expect(getByRole("button", { name: "阅读状态: 搁置" }).className).not.toContain("opacity-0");
    expect(getByRole("button", { name: "阅读状态: 在读" }).className).toContain("opacity-0");

    getByRole("button", { name: /^搁置/ }).click();
    await waitFor(() => {
      expect(getByRole("button", { name: "阅读状态: 搁置" }).className).toContain("opacity-0");
    });
  });

  it("keeps secondary Continue Reading cards constrained in column mode", async () => {
    setupInvoke({
      list_books: () => [
        {
          ...book,
          id: "latest",
          title: "Latest Book",
          readingStatus: "reading",
          lastOpenedAt: "2026-06-01T00:00:00+00:00",
        },
        {
          ...book,
          id: "earlier",
          title: "Very Long Secondary Book Title That Must Truncate Inside The Hero Column",
          readingStatus: "reading",
          lastOpenedAt: "2026-01-01T00:00:00+00:00",
        },
      ],
    });
    const { findByText } = render(
      <LibraryView onOpenBook={() => {}} onOpenSettings={() => {}} />,
    );
    const heading = await findByText("继续阅读");
    const hero = heading.closest("section") as HTMLElement;
    const otherButton = within(hero).getByRole("button", {
      name: "Very Long Secondary Book Title That Must Truncate Inside The Hero Column",
    });
    const otherList = otherButton.parentElement as HTMLElement;

    expect(hero.className).toContain("@container");
    expect(otherList.className).toContain("@2xl:flex-col");
    expect(otherList.className).toContain("@2xl:flex-nowrap");
    expect(otherButton.className).toContain("@2xl:w-full");
    expect(otherButton.className).toContain("@2xl:min-w-0");
  });
});
