import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ImageViewer } from "@/components/ImageViewer";
import { useT } from "@/lib/i18n";
import { isMeaningfulAlt } from "@/lib/reader-figures";
import type { ReaderImage } from "@/lib/reader-images";

/** Resolves an EPUB package image `src` to a displayable object/data URL. */
export type BookImageLoader = (src: string) => Promise<string>;

export const BookImageContext = createContext<BookImageLoader | undefined>(undefined);

/**
 * Inline original Book figure embedded in an assistant reply via
 * `![caption](book-image:SRC)` (or a verbatim `read_chapter` placeholder).
 * Lazily inflates full-resolution bytes from the open EPUB when scrolled near
 * the viewport, opens `ImageViewer` on click, and stays HTML-valid inside `<p>`.
 */
export function BookImage({
  src,
  alt,
  title,
}: {
  src: string;
  alt?: string;
  title?: string;
}) {
  const { t } = useT();
  const loadImageUrl = useContext(BookImageContext);
  const sentinelRef = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
  const [state, setState] = useState<
    { status: "loading" } | { status: "ready"; url: string } | { status: "failed" }
  >({ status: "loading" });
  const [viewing, setViewing] = useState<ReaderImage | null>(null);

  useEffect(() => {
    if (inView || typeof IntersectionObserver === "undefined") return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView || !loadImageUrl) return;
    let cancelled = false;
    setState({ status: "loading" });
    void loadImageUrl(src).then(
      (url) => {
        if (cancelled) return;
        setState(url ? { status: "ready", url } : { status: "failed" });
      },
      () => {
        if (!cancelled) setState({ status: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [inView, loadImageUrl, src]);

  if (!loadImageUrl) return null;
  if (!inView) {
    return (
      <span
        ref={sentinelRef}
        aria-hidden="true"
        className="not-prose my-2 block h-28 w-44 rounded-lg bg-muted/40"
      />
    );
  }
  if (state.status === "failed") return null;

  const caption = title?.trim() || (alt && isMeaningfulAlt(alt) ? alt.trim() : "");
  const label = caption || t("chat.guide.figureFallback");

  return (
    <>
      <span
        data-testid="book-image"
        data-book-image-src={src}
        className="not-prose my-2 flex w-fit max-w-full flex-col overflow-hidden rounded-lg border bg-muted/30"
      >
        <button
          type="button"
          disabled={state.status !== "ready"}
          onClick={() =>
            state.status === "ready" &&
            setViewing({
              src: state.url,
              alt: label,
              ...(caption ? { caption } : {}),
            })
          }
          className="group relative flex min-h-24 cursor-zoom-in items-center justify-center overflow-hidden bg-background/60 p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
          aria-label={t("chat.guide.openFigure", { label })}
        >
          {state.status === "ready" ? (
            <img
              src={state.url}
              alt={label}
              loading="lazy"
              className="max-h-72 w-auto max-w-full rounded object-contain transition-transform duration-150 group-hover:scale-[1.01]"
              onError={() => setState({ status: "failed" })}
            />
          ) : (
            <span className="block h-28 w-44 animate-pulse rounded bg-muted" aria-hidden="true" />
          )}
        </button>
        {caption && (
          <span className="border-t px-2.5 py-1 text-2xs leading-snug text-muted-foreground">
            {caption}
          </span>
        )}
      </span>
      {viewing && <ImageViewer image={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
