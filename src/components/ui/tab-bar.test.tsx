// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TabBar } from "@/components/ui/tab-bar";

const TABS = [
  { value: "toc", label: "Contents" },
  { value: "annotations", label: "Annotations", count: 4 },
  { value: "search", label: "Search" },
] as const;

afterEach(cleanup);

describe("TabBar", () => {
  it("renders tablist/tab semantics with roving tabIndex", () => {
    const { getByRole } = render(
      <TabBar value="annotations" options={TABS} onChange={vi.fn()} ariaLabel="Reader panel" />,
    );
    expect(getByRole("tablist", { name: "Reader panel" })).toBeTruthy();
    const toc = getByRole("tab", { name: "Contents" });
    const annotations = getByRole("tab", { name: /Annotations/ });
    expect(toc.getAttribute("aria-selected")).toBe("false");
    expect(toc.tabIndex).toBe(-1);
    expect(annotations.getAttribute("aria-selected")).toBe("true");
    expect(annotations.tabIndex).toBe(0);
  });

  it("supports ArrowLeft, ArrowRight, Home, and End keyboard navigation", () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <TabBar value="toc" options={TABS} onChange={onChange} ariaLabel="Reader panel" />,
    );
    const toc = getByRole("tab", { name: "Contents" });
    const annotations = getByRole("tab", { name: /Annotations/ });
    const search = getByRole("tab", { name: "Search" });

    toc.focus();
    fireEvent.keyDown(toc, { key: "ArrowRight" });
    expect(document.activeElement).toBe(annotations);
    expect(onChange).toHaveBeenLastCalledWith("annotations");

    fireEvent.keyDown(annotations, { key: "End" });
    expect(document.activeElement).toBe(search);
    expect(onChange).toHaveBeenLastCalledWith("search");

    fireEvent.keyDown(search, { key: "Home" });
    expect(document.activeElement).toBe(toc);
    expect(onChange).toHaveBeenLastCalledWith("toc");

    fireEvent.keyDown(toc, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(search);
    expect(onChange).toHaveBeenLastCalledWith("search");
  });

  it("supports touch sizing without breaking tab semantics", () => {
    const { getByRole } = render(
      <TabBar value="toc" options={TABS} onChange={vi.fn()} size="touch" ariaLabel="Mobile drawer" />,
    );
    expect(getByRole("tablist", { name: "Mobile drawer" }).dataset.size).toBe("touch");
  });
});
