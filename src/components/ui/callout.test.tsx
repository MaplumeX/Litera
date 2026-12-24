// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Callout } from "@/components/ui/callout";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

afterEach(cleanup);

describe("Callout", () => {
  it("uses alert role for destructive tone and status role for info/warning/success", () => {
    const { getByRole, rerender } = render(<Callout tone="destructive">Sync failed</Callout>);
    expect(getByRole("alert").textContent).toContain("Sync failed");

    rerender(<Callout tone="warning">Long chapter range</Callout>);
    expect(getByRole("status").textContent).toContain("Long chapter range");
  });

  it("renders action and dismiss controls cleanly", () => {
    const onDismiss = vi.fn();
    const { getByRole, getByText } = render(
      <Callout
        tone="destructive"
        action={<button type="button">Retry</button>}
        onDismiss={onDismiss}
        dismissLabel="Close alert"
      >
        Connection lost
      </Callout>,
    );
    expect(getByText("Retry")).toBeTruthy();
    fireEvent.click(getByRole("button", { name: "Close alert" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("Badge & Skeleton", () => {
  it("renders Badge with semantic data-tone and Skeleton hidden from screen readers", () => {
    const { getByText, container } = render(
      <div>
        <Badge tone="success">Finished</Badge>
        <Skeleton className="h-4 w-24" />
      </div>,
    );
    const badge = getByText("Finished");
    expect(badge.dataset.slot).toBe("badge");
    expect(badge.dataset.tone).toBe("success");

    const skeleton = container.querySelector('[data-slot="skeleton"]');
    expect(skeleton?.getAttribute("aria-hidden")).toBe("true");
  });
});
