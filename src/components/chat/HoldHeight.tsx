import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * While `active`, the block grows but never shrinks. Parts of a streaming
 * answer come and go (live thinking is replaced by a one-line tool step), and
 * a transcript that gets shorter drags the reader's scroll position up with it.
 */
export function HoldHeight({
  active,
  className,
  children,
}: {
  active: boolean;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !active) return;
    // Keep scroll anchoring out of the mutating streaming block so collapsing
    // live thinking when text starts cannot pull scrollTop upward.
    element.style.overflowAnchor = "none";
    let held = element.getBoundingClientRect().height;
    if (held > 0) element.style.minHeight = `${held}px`;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height <= held) return;
      held = entry.contentRect.height;
      element.style.minHeight = `${held}px`;
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      element.style.minHeight = "";
      element.style.overflowAnchor = "";
    };
  }, [active]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
