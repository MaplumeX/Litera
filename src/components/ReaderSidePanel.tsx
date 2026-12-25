import type { ReactNode } from "react";
import { TabBar } from "@/components/ui/tab-bar";
import { useT, type MessageKey } from "@/lib/i18n";

export type ReaderSidePanelTab = "toc" | "annotations" | "search";

const TABS: { value: ReaderSidePanelTab; labelKey: MessageKey }[] = [
  { value: "toc", labelKey: "toc.title" },
  { value: "annotations", labelKey: "annotations.title" },
  { value: "search", labelKey: "search.title" },
];

interface ReaderSidePanelProps {
  tab: ReaderSidePanelTab;
  onTabChange: (tab: ReaderSidePanelTab) => void;
  /** Header actions for the active tab, right-aligned. */
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * The reader's one side panel: Contents, Annotations and Search share a
 * frame and switch by tab, so all are one titlebar button away and look alike.
 */
export function ReaderSidePanel({ tab, onTabChange, actions, children }: ReaderSidePanelProps) {
  const { t } = useT();
  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center gap-1.5 px-2.5">
        <TabBar
          value={tab}
          onChange={onTabChange}
          options={TABS.map((option) => ({
            value: option.value,
            label: t(option.labelKey),
          }))}
        />
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </div>
      <div role="tabpanel" className="min-h-0 flex-1">
        {children}
      </div>
    </div>
  );
}
