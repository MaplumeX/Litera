import { useState } from "react";
import { CornerDownLeft, RefreshCw, Undo2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { MobileSheet } from "@/mobile/MobileSheet";
import type { GuideStepNode, GuideStepRevisionOption } from "@/lib/guide-document";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { GuideStepPace, StepRevisionOptions } from "@/types/agent";

const PACES: readonly GuideStepPace[] = ["compact", "standard", "deep"];

function paceLabel(pace: GuideStepPace, t: ReturnType<typeof useT>["t"]): string {
  if (pace === "compact") return t("guide.paceCompact");
  if (pace === "deep") return t("guide.paceDeep");
  return t("guide.paceStandard");
}

function shortModelName(modelId: string): string {
  const parts = modelId.split("/");
  const base = parts[parts.length - 1] ?? modelId;
  return base.length > 22 ? `${base.slice(0, 21)}…` : base;
}

/** Human-readable semantic label for one revision option of a Guided step. */
export function formatRevisionLabel(
  rev: GuideStepRevisionOption,
  index: number,
  t: ReturnType<typeof useT>["t"],
): string {
  if (rev.isOriginal) {
    if (rev.pace && rev.pace !== "standard") {
      return `${t("guide.revisionOriginal")} · ${paceLabel(rev.pace, t)}`;
    }
    return t("guide.revisionOriginal");
  }
  const tags: string[] = [];
  if (rev.pace) tags.push(paceLabel(rev.pace, t));
  if (rev.styleOverride) {
    const clean = rev.styleOverride.trim();
    const snippet = clean.length > 14 ? `${clean.slice(0, 14)}…` : clean;
    tags.push(`“${snippet}”`);
  }
  if (rev.modelId && tags.length < 2) {
    tags.push(shortModelName(rev.modelId));
  }
  const version = t("guide.revisionVersion", { n: index + 1 });
  return tags.length > 0 ? `${version} · ${tags.join(" · ")}` : version;
}

interface GuideStepReexplainPopoverProps {
  step: GuideStepNode;
  disabled: boolean;
  mobile?: boolean;
  availableModels?: readonly string[];
  currentModel?: string | null;
  onRevise: (options: StepRevisionOptions) => void;
  onUndoLatestStep?: () => void;
}

/**
 * Intent-driven re-explain menu for a single Guided step:
 * 1-click same-settings retry, depth quick-pills (`pace`), optional model
 * override, one-line steering instruction (`styleOverride`), and tip-only
 * "Undo step & re-pick range". Uses a bottom sheet on mobile.
 */
export function GuideStepReexplainPopover({
  step,
  disabled,
  mobile = false,
  availableModels = [],
  currentModel = null,
  onRevise,
  onUndoLatestStep,
}: GuideStepReexplainPopoverProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [selectedModel, setSelectedModel] = useState<string>("");

  const activeRev = step.revisions.find((r) => r.id === step.activeRevisionId) ?? step.revisions[0];
  const activePace: GuideStepPace = activeRev?.pace ?? "standard";
  const otherModels = availableModels.filter((m) => m && m !== currentModel);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setInstruction("");
      setSelectedModel("");
    }
  };

  const triggerRevise = (options: StepRevisionOptions) => {
    setOpen(false);
    setInstruction("");
    setSelectedModel("");
    onRevise(options);
  };

  const handleSubmitInstruction = () => {
    const clean = instruction.trim();
    if (!clean) return;
    triggerRevise({
      styleOverride: clean,
      ...(selectedModel ? { modelOverride: selectedModel } : {}),
    });
  };

  const content = (
    <div className={cn("space-y-2.5", mobile && "space-y-3.5 px-5 pt-1 pb-5")}>
      <button
        type="button"
        data-testid="guide-reexplain-same"
        onClick={() => triggerRevise({})}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-2 text-left font-medium text-foreground transition-colors hover:bg-foreground/5",
          mobile ? "min-h-11 rounded-xl px-3 text-sm active:bg-foreground/5" : "py-1.5 text-xs",
        )}
      >
        <RefreshCw className={cn("shrink-0 text-muted-foreground", mobile ? "h-4 w-4" : "h-3.5 w-3.5")} aria-hidden />
        <span>{t("guide.reexplainSame")}</span>
      </button>

      <div className="space-y-1.5 border-t border-border/60 pt-2.5">
        <div className="px-1 text-2xs font-medium text-muted-foreground">
          {t("guide.reexplainDepth")}
        </div>
        <div className={cn("grid grid-cols-3", mobile ? "gap-2" : "gap-1")}>
          {PACES.map((pace) => {
            const isCurrent = pace === activePace;
            return (
              <button
                key={pace}
                type="button"
                data-testid={`guide-reexplain-pace-${pace}`}
                onClick={() => triggerRevise({ pace })}
                className={cn(
                  "border px-2 transition-colors",
                  mobile ? "min-h-11 rounded-xl text-sm" : "rounded-md py-1 text-xs",
                  isCurrent
                    ? "border-primary/40 bg-primary/10 font-medium text-primary"
                    : "border-border/70 bg-background text-foreground/85 hover:bg-foreground/5",
                )}
              >
                {paceLabel(pace, t)}
              </button>
            );
          })}
        </div>
      </div>

      {otherModels.length > 0 && (
        <div className="space-y-1.5 border-t border-border/60 pt-2.5">
          <label
            htmlFor={`reexplain-model-${step.id}`}
            className="block px-1 text-2xs font-medium text-muted-foreground"
          >
            {t("guide.reexplainModel")}
          </label>
          <select
            id={`reexplain-model-${step.id}`}
            data-testid="guide-reexplain-model-select"
            value={selectedModel}
            onChange={(event) => {
              const value = event.target.value;
              if (!value) {
                setSelectedModel("");
                return;
              }
              if (instruction.trim()) {
                setSelectedModel(value);
              } else {
                triggerRevise({ modelOverride: value });
              }
            }}
            className={cn(
              "w-full rounded-md border border-border/70 bg-background px-2 font-mono text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring",
              mobile ? "h-10 rounded-xl px-3 text-xs" : "h-7 text-2xs",
            )}
          >
            <option value="">{currentModel ? shortModelName(currentModel) : "—"}</option>
            {otherModels.map((modelId) => (
              <option key={modelId} value={modelId}>
                {modelId}
              </option>
            ))}
          </select>
        </div>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmitInstruction();
        }}
        className="flex items-center gap-1.5 border-t border-border/60 pt-2.5"
      >
        <input
          type="text"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          placeholder={t("guide.reexplainInstructionPlaceholder")}
          aria-label={t("guide.reexplainInstructionPlaceholder")}
          data-testid="guide-reexplain-instruction"
          className={cn(
            "min-w-0 flex-1 rounded-md border border-border/70 bg-background px-2 text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring",
            mobile ? "h-10 rounded-xl px-3 text-sm" : "h-7 text-xs",
          )}
        />
        <button
          type="submit"
          disabled={!instruction.trim()}
          aria-label={t("guide.reexplainSubmit")}
          data-testid="guide-reexplain-submit"
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40",
            mobile ? "h-10 w-10 rounded-xl" : "h-7 w-7",
          )}
        >
          <CornerDownLeft className={mobile ? "h-4 w-4" : "h-3.5 w-3.5"} />
        </button>
      </form>

      {step.isLatestStep && onUndoLatestStep && (
        <div className="border-t border-border/60 pt-2">
          <button
            type="button"
            data-testid="guide-step-undo-latest"
            onClick={() => {
              setOpen(false);
              onUndoLatestStep();
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2 text-left text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground",
              mobile ? "min-h-11 rounded-xl px-3 text-sm active:bg-foreground/5" : "py-1.5 text-xs",
            )}
          >
            <Undo2 className={cn("shrink-0", mobile ? "h-4 w-4" : "h-3.5 w-3.5")} aria-hidden />
            <span>{t("guide.stepUndoLatest")}</span>
          </button>
        </div>
      )}
    </div>
  );

  const triggerButton = (
    <button
      type="button"
      disabled={disabled}
      aria-label={t("guide.stepRegenerate")}
      data-testid="guide-step-reexplain-trigger"
      onClick={mobile ? () => setOpen(true) : undefined}
      className={cn(
        "inline-flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
        mobile ? "h-8 w-8 active:bg-foreground/5" : "h-6 w-6",
      )}
    >
      <RefreshCw className={mobile ? "h-3.5 w-3.5" : "h-3 w-3"} />
    </button>
  );

  if (mobile) {
    return (
      <>
        {triggerButton}
        <MobileSheet open={open} onOpenChange={handleOpenChange} title={t("guide.stepRegenerate")}>
          {content}
        </MobileSheet>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal={false}>
      <Tip label={t("guide.stepRegenerate")}>
        <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      </Tip>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-72 max-w-[calc(100vw-2rem)] p-2.5"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}
