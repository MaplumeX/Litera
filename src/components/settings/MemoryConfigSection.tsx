import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listBuiltinModelIds } from "@/agent/runtime/model-resolution";
import { useAgentConfig } from "@/lib/use-agent-config";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  AGENT_PROVIDERS,
  CHATGPT_PROVIDER_ID,
  findProviderExample,
  isCustomProviderId,
} from "@/types/agent-config";

const FOLLOW_MAIN = "__follow_main__";
const BASE_THINKING_LEVELS = ["off", "low", "medium", "high", "xhigh", "max"] as const;

/** Settings › AI: independent model and thinking level for background Book memory generation. */
export function MemoryConfigSection() {
  const { t } = useT();
  const { snapshot, load, saveMemoryConfig, saving, error } = useAgentConfig();

  const [provider, setProvider] = useState(FOLLOW_MAIN);
  const [model, setModel] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState(FOLLOW_MAIN);
  const [catalogModels, setCatalogModels] = useState<string[]>([]);
  const [justSaved, setJustSaved] = useState(false);

  const lastSyncedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const savedProvider = snapshot?.memoryConfig?.provider ?? FOLLOW_MAIN;
  const savedModel = snapshot?.memoryConfig?.provider ? (snapshot.memoryConfig.model ?? "") : "";
  const savedThinking = snapshot?.memoryConfig?.thinkingLevel ?? FOLLOW_MAIN;
  const savedKey = snapshot ? `${savedProvider}\0${savedModel}\0${savedThinking}` : null;

  useEffect(() => {
    if (savedKey === null || lastSyncedKeyRef.current === savedKey) return;
    lastSyncedKeyRef.current = savedKey;
    setProvider(savedProvider);
    setModel(savedModel);
    setThinkingLevel(savedThinking);
  }, [savedKey, savedProvider, savedModel, savedThinking]);

  const configuredBuiltinProviders = useMemo(() => {
    if (!snapshot) return [];
    const withKey = new Set(snapshot.providersWithKey ?? []);
    return AGENT_PROVIDERS.filter((entry) =>
      entry.id === CHATGPT_PROVIDER_ID
        ? Boolean(snapshot.chatgptAccount)
        : withKey.has(entry.id),
    );
  }, [snapshot]);

  const configuredCustomProviders = useMemo(
    () => (snapshot?.customProviders ?? []).filter((entry) => entry.hasApiKey && entry.models.length > 0),
    [snapshot],
  );

  const selectedCustom = useMemo(
    () =>
      provider !== FOLLOW_MAIN && isCustomProviderId(provider)
        ? (configuredCustomProviders.find((entry) => entry.id === provider) ?? null)
        : null,
    [provider, configuredCustomProviders],
  );

  const providerUnavailable = useMemo(() => {
    if (provider === FOLLOW_MAIN || !snapshot) return false;
    if (isCustomProviderId(provider)) return !selectedCustom;
    return !configuredBuiltinProviders.some((entry) => entry.id === provider);
  }, [provider, snapshot, selectedCustom, configuredBuiltinProviders]);

  const chatgptModels = snapshot?.chatgptAccount?.models ?? [];
  const usesBuiltinCatalog =
    provider !== FOLLOW_MAIN &&
    !providerUnavailable &&
    !isCustomProviderId(provider) &&
    !(provider === CHATGPT_PROVIDER_ID && chatgptModels.length > 0);

  useEffect(() => {
    if (!usesBuiltinCatalog) {
      setCatalogModels([]);
      return;
    }
    let cancelled = false;
    void listBuiltinModelIds(provider).then((ids) => {
      if (cancelled) return;
      setCatalogModels(ids);
      setModel((current) => {
        if (current && (ids.includes(current) || provider === CHATGPT_PROVIDER_ID)) return current;
        const example = findProviderExample(provider);
        if (example && ids.includes(example)) return example;
        return ids[0] ?? current;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [provider, usesBuiltinCatalog]);

  const availableModels = useMemo(() => {
    if (provider === FOLLOW_MAIN) return [];
    if (isCustomProviderId(provider)) return selectedCustom?.models ?? [];
    if (provider === CHATGPT_PROVIDER_ID && chatgptModels.length > 0) return chatgptModels;
    return catalogModels;
  }, [provider, selectedCustom, chatgptModels, catalogModels]);

  const thinkingOptions = useMemo(() => {
    const levels: string[] = [...BASE_THINKING_LEVELS];
    if (thinkingLevel === "minimal" || savedThinking === "minimal") {
      levels.splice(1, 0, "minimal");
    }
    return levels;
  }, [thinkingLevel, savedThinking]);

  const mainThinkingLevel = snapshot?.thinkingLevel || "medium";
  const mainModelSummary = snapshot?.configured && snapshot.model ? snapshot.model : null;

  const isDefault = provider === FOLLOW_MAIN && thinkingLevel === FOLLOW_MAIN;
  const isDirty =
    snapshot !== null &&
    (provider !== savedProvider ||
      (provider !== FOLLOW_MAIN && model.trim() !== savedModel) ||
      thinkingLevel !== savedThinking);
  const canSave =
    !saving &&
    isDirty &&
    (provider === FOLLOW_MAIN || (!providerUnavailable && model.trim() !== ""));

  const handleProviderChange = (next: string) => {
    setProvider(next);
    setJustSaved(false);
    if (next === FOLLOW_MAIN) {
      setModel("");
      return;
    }
    if (next === savedProvider && savedModel) {
      setModel(savedModel);
      return;
    }
    if (isCustomProviderId(next)) {
      const cp = configuredCustomProviders.find((entry) => entry.id === next);
      setModel(cp?.models[0] ?? "");
      return;
    }
    if (next === CHATGPT_PROVIDER_ID) {
      setModel(chatgptModels[0] ?? "");
      return;
    }
    setModel(findProviderExample(next));
  };

  const handleReset = () => {
    setProvider(FOLLOW_MAIN);
    setModel("");
    setThinkingLevel(FOLLOW_MAIN);
    setJustSaved(false);
  };

  const handleSave = async () => {
    setJustSaved(false);
    try {
      await saveMemoryConfig({
        provider: provider === FOLLOW_MAIN ? null : provider,
        model: provider === FOLLOW_MAIN ? null : model.trim(),
        thinkingLevel: thinkingLevel === FOLLOW_MAIN ? null : thinkingLevel,
      });
      setJustSaved(true);
    } catch {
      // error state is surfaced from the hook
    }
  };

  const unavailableProviderLabel =
    AGENT_PROVIDERS.find((entry) => entry.id === provider)?.label ?? provider;

  return (
    <div className="space-y-3" data-testid="memory-config-section">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm font-medium">{t("settings.memoryConfig.title")}</Label>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={handleReset}
          disabled={isDefault || saving}
        >
          {t("settings.memoryConfig.reset")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("settings.memoryConfig.description")}</p>

      <div className="space-y-3">
        <div>
          <Label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("settings.memoryConfig.provider")}
          </Label>
          <Select value={provider} onValueChange={handleProviderChange} disabled={saving || !snapshot}>
            <SelectTrigger
              className="w-full"
              aria-label={t("settings.memoryConfig.provider")}
              disabled={saving || !snapshot}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="w-[var(--radix-select-trigger-width)]">
              <SelectGroup>
                <SelectItem value={FOLLOW_MAIN}>
                  <span className="truncate">
                    {mainModelSummary
                      ? t("settings.memoryConfig.followMainWithModel", { model: mainModelSummary })
                      : t("settings.memoryConfig.followMain")}
                  </span>
                </SelectItem>
              </SelectGroup>
              {providerUnavailable && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectItem value={provider}>
                      <span className="truncate">
                        {t("settings.memoryConfig.providerUnavailable", {
                          provider: unavailableProviderLabel,
                        })}
                      </span>
                    </SelectItem>
                  </SelectGroup>
                </>
              )}
              {configuredBuiltinProviders.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    {configuredBuiltinProviders.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        <span className="truncate">{entry.label}</span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
              {configuredCustomProviders.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>{t("agent.custom")}</SelectLabel>
                    {configuredCustomProviders.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        <span className="truncate">
                          {t("agent.customSuffix", { name: entry.name })}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
            </SelectContent>
          </Select>
          {providerUnavailable ? (
            <p className="mt-1 text-xs text-destructive">
              {t("settings.memoryConfig.unavailableHint")}
            </p>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("settings.memoryConfig.providersHint")}
            </p>
          )}
        </div>

        {provider !== FOLLOW_MAIN && (
          <div>
            <Label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("settings.memoryConfig.model")}
            </Label>
            <MemoryModelCombobox
              models={availableModels}
              value={model}
              allowCustomInput={provider === CHATGPT_PROVIDER_ID}
              disabled={saving || providerUnavailable}
              ariaLabel={t("settings.memoryConfig.model")}
              onSelect={(next) => {
                setModel(next);
                setJustSaved(false);
              }}
            />
          </div>
        )}

        <div>
          <Label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("settings.memoryConfig.thinkingLevel")}
          </Label>
          <Select
            value={thinkingLevel}
            onValueChange={(next) => {
              setThinkingLevel(next);
              setJustSaved(false);
            }}
            disabled={saving || !snapshot}
          >
            <SelectTrigger
              className="w-full"
              aria-label={t("settings.memoryConfig.thinkingLevel")}
              disabled={saving || !snapshot}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="w-[var(--radix-select-trigger-width)]">
              <SelectItem value={FOLLOW_MAIN}>
                <span className="truncate">
                  {t("settings.memoryConfig.followMainThinking", { level: mainThinkingLevel })}
                </span>
              </SelectItem>
              <SelectSeparator />
              {thinkingOptions.map((level) => (
                <SelectItem key={level} value={level}>
                  {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        {justSaved && (
          <span className="text-xs text-muted-foreground" role="status">
            {t("settings.memoryConfig.saved")}
          </span>
        )}
        <Button size="sm" onClick={() => void handleSave()} disabled={!canSave}>
          {saving ? t("agent.saving") : t("common.save")}
        </Button>
      </div>
    </div>
  );
}

function MemoryModelCombobox({
  models,
  value,
  onSelect,
  ariaLabel,
  allowCustomInput = false,
  disabled = false,
}: {
  models: string[];
  value: string;
  onSelect: (id: string) => void;
  ariaLabel: string;
  allowCustomInput?: boolean;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const listModels = value && !models.includes(value) ? [value, ...models] : models;
  const canCreate = allowCustomInput && trimmed !== "" && !listModels.includes(trimmed);

  const pick = (id: string) => {
    onSelect(id);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      modal
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          <span className={cn("min-w-0 truncate font-mono text-xs", !value && "font-sans text-muted-foreground")}>
            {value || t("agent.enterModelId")}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] flex-col overflow-hidden p-0"
      >
        <Command className="min-h-0 flex-1">
          <CommandInput
            placeholder={t("agent.modelSearch")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="min-h-0 flex-1 max-h-64">
            <CommandEmpty>{t("agent.modelEmpty")}</CommandEmpty>
            <CommandGroup>
              {listModels.map((id) => (
                <CommandItem key={id} value={id} onSelect={() => pick(id)}>
                  <CheckIcon className={cn("size-4", value === id ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 truncate font-mono text-xs">{id}</span>
                </CommandItem>
              ))}
              {canCreate && (
                <CommandItem value={trimmed} keywords={[trimmed]} onSelect={() => pick(trimmed)}>
                  {t("agent.useModelId", { id: trimmed })}
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
