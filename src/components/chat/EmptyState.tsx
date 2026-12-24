import { BookOpen, Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState as UiEmptyState } from "@/components/ui/empty-state";
import { useT, type MessageKey } from "@/lib/i18n";

interface EmptyStateProps {
  hasSelection: boolean;
  bookReady: boolean;
  /** A Guided session: explain the mode instead of offering prompts. */
  guided?: boolean;
  onSuggestion: (text: string) => void;
}

const SELECTION_SUGGESTIONS: MessageKey[] = [
  "chat.suggest.explain",
  "chat.suggest.viewpoint",
  "chat.suggest.rephrase",
];
const BOOK_SUGGESTIONS: MessageKey[] = [
  "chat.suggest.summarize",
  "chat.suggest.about",
  "chat.suggest.outline",
];

export function EmptyState({ hasSelection, bookReady, guided = false, onSuggestion }: EmptyStateProps) {
  const { t } = useT();
  if (guided) {
    return (
      <UiEmptyState
        className="h-full"
        icon={<BookOpen />}
        title={t("chat.guide.emptyTitle")}
        description={t("chat.guide.emptySubtitle")}
      />
    );
  }
  const suggestionKeys = hasSelection ? SELECTION_SUGGESTIONS : bookReady ? BOOK_SUGGESTIONS : [];
  return (
    <UiEmptyState
      className="h-full"
      icon={<Bot />}
      title={t("chat.title")}
      description={bookReady ? t("chat.subtitleReady") : t("chat.subtitleNotReady")}
    >
      {suggestionKeys.length > 0 && (
        <div className="flex w-full max-w-60 flex-col gap-2">
          {suggestionKeys.map((key) => (
            <Button
              key={key}
              variant="outline"
              size="sm"
              className="h-auto justify-start rounded-xl py-1.5 text-left font-normal whitespace-normal"
              onClick={() => onSuggestion(t(key))}
            >
              {t(key)}
            </Button>
          ))}
        </div>
      )}
    </UiEmptyState>
  );
}
