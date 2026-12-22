// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { lockColResizeCursor } from "./resize-cursor";

describe("lockColResizeCursor", () => {
  it("adds and removes the col-resizing class idempotently", () => {
    const release = lockColResizeCursor();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(true);

    release();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(false);

    // Calling release twice must not underflow the counter.
    release();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(false);
  });

  it("keeps the class active until every overlapping lock releases", () => {
    const releaseA = lockColResizeCursor();
    const releaseB = lockColResizeCursor();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(true);

    releaseA();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(true);

    releaseA();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(true);

    releaseB();
    expect(document.documentElement.classList.contains("col-resizing")).toBe(false);
  });
});
