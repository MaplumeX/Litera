import { convertFileSrc } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { BookActionContext } from "@/components/BookActionsMenu";
import { BookCoverImage, bookActions } from "@/components/BookCard";
import { Tip } from "@/components/ui/tooltip";
import { paletteStyle, useCoverPalette } from "@/lib/cover-palette";
import { useT } from "@/lib/i18n";
import {
  formatLibraryTimestamp,
  progressPercent,
  withCoverRevision,
} from "@/lib/library-shelf";
import type { BookRecord, ReadingStatus } from "@/types/library";

interface ContinueReadingHeroProps {
  books: readonly BookRecord[];
  coverRev: Record<string, number>;
  openingBookId: string | null;
  onOpen: (bookId: string) => void | Promise<void>;
  onDelete: (bookId: string) => void;
  onDetails: (book: BookRecord) => void;
  onToggleStar?: (book: BookRecord) => void;
  onChangeStatus?: (book: BookRecord, status: ReadingStatus) => void;
  onEnterSelect?: (bookId: string) => void;
  deleteDisabled?: boolean;
  openDisabled?: boolean;
}

/**
 * The top of the shelf: the Book last read, lit in its cover's colour, and the
 * others in progress beside it. The card always shows the Book last read; the
 * others open with a click and take its place by being read, never by hover,
 * so what the card shows is always what its Resume button opens.
 */
export function ContinueReadingHero({
  books,
  coverRev,
  openingBookId,
  onOpen,
  onDelete,
  onDetails,
  onToggleStar,
  onChangeStatus,
  onEnterSelect,
  deleteDisabled = false,
  openDisabled = false,
}: ContinueReadingHeroProps) {
  const { t, locale } = useT();
  const shown = books[0];
  const shownCover = shown.coverPath
    ? withCoverRevision(convertFileSrc(shown.coverPath), coverRev[shown.id])
    : null;
  const palette = useCoverPalette(shownCover, shown.title);
  const pct = progressPercent(shown.lastFraction);
  const opening = openingBookId === shown.id;
  const others = books.slice(1);
  const actionsFor = (book: BookRecord) =>
    bookActions(book, {
      onOpen,
      onDetails,
      onDelete,
      deleteDisabled,
      onToggleStar,
      onChangeStatus,
      onEnterSelect,
    });
  const meta = [
    shown.author,
    shown.lastOpenedAt && formatLibraryTimestamp(shown.lastOpenedAt, locale),
  ].filter(Boolean);

  return (
    <section
      data-shelf="recent"
      className="@container cover-ambient flex flex-wrap items-center gap-x-6 gap-y-4 rounded-2xl p-5 sm:px-6 sm:py-5"
      style={paletteStyle(palette)}
    >
      <BookActionContext {...actionsFor(shown)}>
        <button
          type="button"
          aria-label={shown.title}
          disabled={opening || openDisabled}
          onClick={() => void onOpen(shown.id)}
          className="relative block aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-cover shadow-[0_2px_6px_rgb(0_0_0/28%),0_16px_36px_rgb(0_0_0/36%)] transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-70 motion-reduce:transition-none sm:w-24"
        >
          <BookCoverImage book={shown} coverRev={coverRev[shown.id]} />
        </button>
      </BookActionContext>

      <div className="min-w-[min(12rem,100%)] flex-1">
        <h2 className="text-xs font-medium text-white/75">{t("library.continueReading")}</h2>
        <p className="mt-1 line-clamp-2 break-words text-xl leading-snug font-semibold tracking-[-0.02em] sm:text-2xl">
          {shown.title}
        </p>
        {meta.length > 0 && <p className="mt-1 truncate text-sm text-white/75">{meta.join(" · ")}</p>}
        <div className="mt-3.5 flex max-w-md items-center gap-3">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/20">
            <span
              className="block h-full rounded-full bg-white transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${pct ?? 0}%` }}
            />
          </span>
          <span className="shrink-0 text-xs font-medium text-white/85 tabular-nums">
            {opening ? t("library.opening") : pct == null ? t("library.noProgress") : `${pct}%`}
          </span>
        </div>
        <Button
          size="sm"
          shape="pill"
          className="mt-3.5 bg-cover-cta px-4 text-cover-cta-foreground shadow-[0_2px_8px_rgb(0_0_0/20%)] hover:bg-cover-cta/92 focus-visible:ring-white/50"
          disabled={opening || openDisabled}
          onClick={() => void onOpen(shown.id)}
        >
          {t("library.resume")}
        </Button>
      </div>

      {others.length > 0 && (
        <div className="flex w-full shrink-0 flex-wrap gap-2 @2xl:w-60 @2xl:flex-col @2xl:flex-nowrap">
          {others.map((book) => {
            const bookPct = progressPercent(book.lastFraction);
            return (
              <BookActionContext key={book.id} {...actionsFor(book)}>
                <Tip label={bookPct == null ? book.title : `${book.title} · ${bookPct}%`}>
                  <button
                    type="button"
                    aria-label={book.title}
                    disabled={openingBookId === book.id || openDisabled}
                    onClick={() => void onOpen(book.id)}
                    className="flex min-w-[min(11rem,100%)] flex-1 items-center gap-2.5 rounded-xl bg-white/[0.09] p-2 text-left ring-1 ring-white/[0.12] transition-[background-color,transform] duration-200 hover:bg-white/[0.15] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60 motion-reduce:transition-none @2xl:w-full @2xl:min-w-0 @2xl:flex-none"
                  >
                    <span className="relative block aspect-[2/3] w-8 shrink-0 overflow-hidden rounded-[4px] shadow-[0_2px_6px_rgb(0_0_0/30%)]">
                      <BookCoverImage book={book} coverRev={coverRev[book.id]} small />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-white/95">
                        {book.title}
                      </span>
                      <span className="mt-1.5 flex items-center gap-2">
                        <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/20">
                          <span
                            className="block h-full rounded-full bg-white/90"
                            style={{ width: `${bookPct ?? 0}%` }}
                          />
                        </span>
                        <span className="shrink-0 text-2xs tabular-nums text-white/75">
                          {bookPct == null ? "—" : `${bookPct}%`}
                        </span>
                      </span>
                    </span>
                  </button>
                </Tip>
              </BookActionContext>
            );
          })}
        </div>
      )}
    </section>
  );
}
