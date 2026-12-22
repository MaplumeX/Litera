/**
 * Locks the document cursor to `col-resize` while a split pane divider is being
 * dragged, so moving past the thin divider (or over an EPUB iframe) never
 * flickers back to the default arrow or I-beam cursor.
 *
 * Ref-counted so concurrent or nested drags release cleanly, and each lock
 * returns an idempotent release callback.
 */

const CLASS_NAME = "col-resizing";
let activeLocks = 0;

export function lockColResizeCursor(): () => void {
  let released = false;
  if (typeof document !== "undefined") {
    activeLocks += 1;
    document.documentElement.classList.add(CLASS_NAME);
  }
  return () => {
    if (released) return;
    released = true;
    if (typeof document === "undefined") return;
    activeLocks = Math.max(0, activeLocks - 1);
    if (activeLocks === 0) {
      document.documentElement.classList.remove(CLASS_NAME);
    }
  };
}
