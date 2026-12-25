// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Stepper } from "./stepper";
import { Button } from "./button";

afterEach(cleanup);

describe("Stepper", () => {
  it("steps down and up within bounds and disables buttons at edges", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Stepper
        ariaLabel="Font size"
        value={16}
        displayValue="16"
        min={12}
        max={24}
        step={2}
        unit="px"
        decreaseLabel="Decrease Font size"
        increaseLabel="Increase Font size"
        onChange={onChange}
        inputDataAttr="data-typography-stepper"
      />,
    );

    const input = screen.getByRole("textbox", { name: "Font size" });
    expect(input.hasAttribute("data-typography-stepper")).toBe(true);
    expect(screen.getByText("px")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Increase Font size" }));
    expect(onChange).toHaveBeenCalledWith(18);

    fireEvent.click(screen.getByRole("button", { name: "Decrease Font size" }));
    expect(onChange).toHaveBeenCalledWith(14);

    rerender(
      <Stepper
        ariaLabel="Font size"
        value={12}
        displayValue="12"
        min={12}
        max={24}
        step={2}
        decreaseLabel="Decrease Font size"
        increaseLabel="Increase Font size"
        onChange={onChange}
      />,
    );
    expect((screen.getByRole("button", { name: "Decrease Font size" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("commits typed numeric input on Enter and reverts on Escape", () => {
    const onChange = vi.fn();
    render(
      <Stepper
        ariaLabel="Line height"
        value={1.7}
        displayValue="1.70"
        min={1.2}
        max={2.4}
        step={0.05}
        decreaseLabel="Decrease Line height"
        increaseLabel="Increase Line height"
        onChange={onChange}
      />,
    );

    const input = screen.getByRole("textbox", { name: "Line height" }) as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "2.0" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(2);

    onChange.mockClear();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("1.70");
  });
});

describe("Button shape", () => {
  it("applies rounded-full when shape='pill'", () => {
    render(<Button shape="pill">Continue</Button>);
    const btn = screen.getByRole("button", { name: "Continue" });
    expect(btn.getAttribute("data-shape")).toBe("pill");
    expect(btn.className).toContain("rounded-full");
  });
});
