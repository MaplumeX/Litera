// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageViewer } from "@/components/ImageViewer";

afterEach(cleanup);

const image = { src: "blob:map", alt: "A map" };

function picture(): HTMLImageElement {
  return screen.getByRole("img", { name: "A map" }) as HTMLImageElement;
}

describe("ImageViewer", () => {
  it("opens as a dialog fitted to the window with focus inside", () => {
    render(<ImageViewer image={image} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "A map" })).toBeTruthy();
    expect(picture().style.transform).toContain("scale(1)");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "关闭" }));
  });

  it("zooms with the buttons and resets to fit", () => {
    render(<ImageViewer image={image} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    expect(picture().style.transform).toContain("scale(1.5)");
    expect(screen.getByText("150%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "适应窗口" }));
    expect(picture().style.transform).toContain("scale(1)");
  });

  it("closes on Esc without letting it reach the reader", () => {
    const onClose = vi.fn();
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    render(<ImageViewer image={image} onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    window.removeEventListener("keydown", outer);
    expect(onClose).toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
  });

  it("closes on a click on the backdrop but not on the picture", () => {
    const onClose = vi.fn();
    render(<ImageViewer image={image} onClose={onClose} />);
    const stage = screen.getByTestId("image-viewer-stage");
    fireEvent.pointerDown(picture(), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(picture(), { button: 0, clientX: 10, clientY: 10 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(stage, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 10, clientY: 10 });
    expect(onClose).toHaveBeenCalled();
  });

  it("displays figure caption and note in the footer bar without closing on caption click", () => {
    const onClose = vi.fn();
    render(
      <ImageViewer
        image={{
          src: "blob:chart",
          alt: "image001.png",
          caption: "图 1-1 地方财政收支",
          note: "资料来源：国家统计局",
        }}
        onClose={onClose}
      />,
    );
    const bar = screen.getByTestId("image-viewer-caption");
    expect(bar.textContent).toContain("图 1-1 地方财政收支");
    expect(bar.textContent).toContain("资料来源：国家统计局");
    fireEvent.pointerDown(bar, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(bar, { button: 0, clientX: 10, clientY: 10 });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("hides the caption bar when alt is only a generic filename and no caption/note exists", () => {
    render(<ImageViewer image={{ src: "blob:pic", alt: "image003.jpg" }} onClose={vi.fn()} />);
    expect(screen.queryByTestId("image-viewer-caption")).toBeNull();
  });

  it("switches cursor between grab and grabbing while panning a zoomed image", () => {
    render(<ImageViewer image={image} onClose={vi.fn()} />);
    const stage = screen.getByTestId("image-viewer-stage");
    expect(stage.style.cursor).toBe("zoom-out");
    expect(picture().style.cursor).toBe("zoom-in");

    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    expect(stage.style.cursor).toBe("grab");
    expect(picture().style.cursor).toBe("grab");

    fireEvent.pointerDown(stage, { button: 0, clientX: 20, clientY: 20 });
    expect(stage.style.cursor).toBe("grabbing");
    expect(picture().style.cursor).toBe("grabbing");

    fireEvent.pointerUp(stage, { button: 0, clientX: 40, clientY: 30 });
    expect(stage.style.cursor).toBe("grab");
    expect(picture().style.cursor).toBe("grab");
  });
});
