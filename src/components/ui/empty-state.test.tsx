// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmptyState } from "@/components/ui/empty-state";
import { NavItem } from "@/components/ui/nav-item";

afterEach(cleanup);

describe("EmptyState", () => {
  it("renders title, description, and primary action", () => {
    const onImport = vi.fn();
    const { getByRole, getByText } = render(
      <EmptyState
        title="Library is empty"
        description="Import an EPUB book to begin reading."
        action={
          <button type="button" onClick={onImport}>
            Import Book
          </button>
        }
      />,
    );
    expect(getByRole("heading", { name: "Library is empty" })).toBeTruthy();
    expect(getByText("Import an EPUB book to begin reading.")).toBeTruthy();
    fireEvent.click(getByRole("button", { name: "Import Book" }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });
});

describe("NavItem", () => {
  it("sets aria-current on active item and hides visual zero counts while optionally announcing them", () => {
    const { getByRole, rerender } = render(
      <NavItem active count={3}>
        Reading
      </NavItem>,
    );
    const activeBtn = getByRole("button", { name: /Reading/ });
    expect(activeBtn.getAttribute("aria-current")).toBe("page");
    expect(activeBtn.textContent).toContain("3");

    rerender(
      <NavItem active={false} count={0} announceZeroCount>
        Paused
      </NavItem>,
    );
    const idleBtn = getByRole("button", { name: /Paused/ });
    expect(idleBtn.getAttribute("aria-current")).toBeNull();
    expect(idleBtn.querySelector(".sr-only")?.textContent).toBe("0");
  });
});
