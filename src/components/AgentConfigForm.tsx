import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckIcon, ChevronsUpDown, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAgentConfig } from "@/lib/use-agent-config";
import { invokeErrorMessage } from "@/lib/app-error";
import { cn } from "@/lib/utils";
import {
  AGENT_PROVIDERS,
  CHATGPT_PROVIDER_ID,
  findProviderExample,
  isCustomProviderId,
  type CustomModelLimits,
} from "@/types/agent-config";
import {
  listBuiltinModelIds,
  lookupCatalogModelCapabilities,
  type CatalogModelCapabilities,
} from "@/agent/runtime/model-resolution";
import { useT, type MessageKey } from "@/lib/i18n";

export interface AgentConfigFormProps {
  active?: boolean;
  onClose?: () => void;
}

interface ModelLimitDraft {
  contextWindow: string;
  maxTokens: string;
  reasoning?: boolean;
}

function sameModels(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function toOverrideDrafts(overrides?: Record<string, CustomModelLimits>): Record<string, ModelLimitDraft> {
  if (!overrides) return {};
  const drafts: Record<string, ModelLimitDraft> = {};
  for (const [id, limits] of Object.entries(overrides)) {
    if (
      limits.contextWindow !== undefined ||
      limits.maxTokens !== undefined ||
      limits.reasoning !== undefined
    ) {
      drafts[id] = {
        contextWindow: limits.contextWindow !== undefined ? String(limits.contextWindow) : "",
        maxTokens: limits.maxTokens !== undefined ? String(limits.maxTokens) : "",
        ...(limits.reasoning !== undefined ? { reasoning: limits.reasoning } : {}),
      };
    }
  }
  return drafts;
}

function parseDraftLimit(raw: string): { value?: number; valid: boolean } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: undefined, valid: true };
  if (!/^\d+$/.test(trimmed)) return { valid: false };
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return { valid: false };
  return { value: parsed, valid: true };
}

function validateModelLimitDraft(draft?: ModelLimitDraft): {
  limits?: CustomModelLimits;
  errorKey: MessageKey | null;
} {
  if (!draft) return { errorKey: null };
  const cw = parseDraftLimit(draft.contextWindow);
  const mt = parseDraftLimit(draft.maxTokens);
  if (!cw.valid || !mt.valid) {
    return { errorKey: "agent.invalidLimitPositive" };
  }
  if (cw.value !== undefined && mt.value !== undefined && mt.value > cw.value) {
    return { errorKey: "agent.invalidMaxExceedsContext" };
  }
  if (cw.value === undefined && mt.value === undefined && draft.reasoning === undefined) {
    return { errorKey: null };
  }
  return {
    limits: {
      ...(cw.value !== undefined ? { contextWindow: cw.value } : {}),
      ...(mt.value !== undefined ? { maxTokens: mt.value } : {}),
      ...(draft.reasoning !== undefined ? { reasoning: draft.reasoning } : {}),
    },
    errorKey: null,
  };
}

function normalizeModelOverridesForSave(
  drafts: Record<string, ModelLimitDraft>,
  models: string[],
): { overrides: Record<string, CustomModelLimits>; valid: boolean } {
  const overrides: Record<string, CustomModelLimits> = {};
  for (const id of models) {
    const result = validateModelLimitDraft(drafts[id]);
    if (result.errorKey) return { overrides: {}, valid: false };
    if (result.limits) overrides[id] = result.limits;
  }
  return { overrides, valid: true };
}

function sameModelOverrides(
  a: Record<string, CustomModelLimits>,
  b?: Record<string, CustomModelLimits>,
): boolean {
  const keysA = Object.keys(a);
  const bNormalized = b ?? {};
  const keysB = Object.keys(bNormalized).filter(
    (id) =>
      bNormalized[id]?.contextWindow !== undefined ||
      bNormalized[id]?.maxTokens !== undefined ||
      bNormalized[id]?.reasoning !== undefined,
  );
  if (keysA.length !== keysB.length) return false;
  return keysA.every(
    (id) =>
      a[id]?.contextWindow === bNormalized[id]?.contextWindow &&
      a[id]?.maxTokens === bNormalized[id]?.maxTokens &&
      a[id]?.reasoning === bNormalized[id]?.reasoning,
  );
}

function isLocalBaseUrl(url: string) {
  return /(?:localhost|127\.0\.0\.1|\[::1\])/i.test(url);
}

/** Select value for the "add a custom provider" entry; never persisted. */
const NEW_CUSTOM = "__new_custom__";

export function AgentConfigForm({ active = true, onClose }: AgentConfigFormProps) {
  const { t } = useT();
  const {
    snapshot,
    load,
    save,
    addCustomProvider,
    updateCustomProvider,
    deleteCustomProvider,
    switchProvider,
    listRemoteModels,
    chatgptLogin,
    chatgptCancelLogin,
    chatgptLogout,
    chatgptRefreshModels,
    loading,
    saving,
    signingIn,
    error,
  } = useAgentConfig();

  const seededRef = useRef(false);

  const [provider, setProvider] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [customImageInput, setCustomImageInput] = useState(false);
  const [customModelOverrides, setCustomModelOverrides] = useState<Record<string, ModelLimitDraft>>({});
  const [catalogLimitHint, setCatalogLimitHint] = useState<CatalogModelCapabilities | null>(null);

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [catalogModels, setCatalogModels] = useState<string[]>([]);

  useEffect(() => {
    if (!active) {
      seededRef.current = false;
      setDeleteOpen(false);
      setSuccessMessage(null);
      setRefreshError(null);
      return;
    }
    setSuccessMessage(null);
    setRefreshError(null);
    void load();
  }, [active, load]);

  const fillCustomFields = (
    name: string,
    baseUrl: string,
    models: string[],
    imageInput = false,
    modelOverrides?: Record<string, CustomModelLimits>,
  ) => {
    setCustomName(name);
    setCustomBaseUrl(baseUrl);
    setCustomModels(models);
    setCustomImageInput(imageInput);
    setCustomModelOverrides(toOverrideDrafts(modelOverrides));
  };

  useEffect(() => {
    if (!active || !snapshot || seededRef.current) return;
    const currentProvider = snapshot.provider ?? AGENT_PROVIDERS[0].id;
    setProvider(currentProvider);
    setApiKey("");
    if (isCustomProviderId(currentProvider)) {
      const cp = snapshot.customProviders.find((entry) => entry.id === currentProvider);
      if (cp) {
        fillCustomFields(cp.name, cp.baseUrl, cp.models, cp.imageInput, cp.modelOverrides);
        setModel(
          snapshot.model && cp.models.includes(snapshot.model)
            ? snapshot.model
            : (cp.models[0] ?? ""),
        );
      } else {
        fillCustomFields("", "", []);
        setModel("");
      }
    } else {
      fillCustomFields("", "", []);
      setModel(snapshot.model ?? "");
    }
    seededRef.current = true;
  }, [active, snapshot]);

  const selectedCustom = isCustomProviderId(provider)
    ? snapshot?.customProviders.find((entry) => entry.id === provider) ?? null
    : null;
  const isNewCustom = provider === NEW_CUSTOM;
  const isCustom = selectedCustom !== null || isNewCustom;
  const isChatgpt = provider === CHATGPT_PROVIDER_ID;
  const chatgptAccount = snapshot?.chatgptAccount ?? null;
  // The plan's own listing when sign-in fetched one, else the OpenAI catalog.
  const chatgptModels = chatgptAccount?.models.length ? chatgptAccount.models : catalogModels;
  const hasExistingKey = selectedCustom
    ? selectedCustom.hasApiKey
    : isChatgpt
      ? chatgptAccount !== null
      : !isNewCustom && (snapshot?.providersWithKey.includes(provider) ?? false);

  useEffect(() => {
    if (isCustom || !provider) {
      setCatalogModels([]);
      return;
    }
    let cancelled = false;
    void listBuiltinModelIds(provider).then((ids) => {
      if (!cancelled) setCatalogModels(ids);
    });
    return () => {
      cancelled = true;
    };
  }, [isCustom, provider]);
  useEffect(() => {
    if (!isCustom || !model.trim()) {
      setCatalogLimitHint(null);
      return;
    }
    let cancelled = false;
    void lookupCatalogModelCapabilities(model).then((hint) => {
      if (!cancelled) setCatalogLimitHint(hint);
    });
    return () => {
      cancelled = true;
    };
  }, [isCustom, model]);

  const currentModelDraft = model ? customModelOverrides[model] : undefined;
  const currentLimitErrorKey = isCustom && model ? validateModelLimitDraft(currentModelDraft).errorKey : null;
  const normalizedOverrides = isCustom
    ? normalizeModelOverridesForSave(customModelOverrides, customModels)
    : { overrides: {}, valid: true };
  const probedModelLimits = model ? selectedCustom?.probedLimits?.[model] : undefined;
  const autoContextWindow = probedModelLimits?.contextWindow ?? catalogLimitHint?.contextWindow;
  const autoMaxTokens = probedModelLimits?.maxTokens ?? catalogLimitHint?.maxTokens;
  const autoReasoning =
    catalogLimitHint?.api === "openai-completions" ? catalogLimitHint.reasoning : false;
  const currentReasoningChecked = currentModelDraft?.reasoning ?? autoReasoning;

  const updateCurrentModelLimit = (field: "contextWindow" | "maxTokens", value: string) => {
    if (!model) return;
    setCustomModelOverrides((prev) => {
      const current = prev[model] ?? { contextWindow: "", maxTokens: "" };
      const next = { ...current, [field]: value };
      if (next.contextWindow === "" && next.maxTokens === "" && next.reasoning === undefined) {
        const { [model]: _removed, ...rest } = prev;
        return rest;
      }
      return { ...prev, [model]: next };
    });
  };

  const updateCurrentModelReasoning = (checked: boolean) => {
    if (!model) return;
    setCustomModelOverrides((prev) => {
      const current = prev[model] ?? { contextWindow: "", maxTokens: "" };
      const reasoning = checked === autoReasoning ? undefined : checked;
      const next: ModelLimitDraft = {
        contextWindow: current.contextWindow,
        maxTokens: current.maxTokens,
        ...(reasoning !== undefined ? { reasoning } : {}),
      };
      if (next.contextWindow === "" && next.maxTokens === "" && next.reasoning === undefined) {
        const { [model]: _removed, ...rest } = prev;
        return rest;
      }
      return { ...prev, [model]: next };
    });
  };

  const apiKeyPlaceholder = hasExistingKey
    ? t("agent.apiKeyKeep")
    : isCustom && isLocalBaseUrl(customBaseUrl)
      ? t("agent.localApiKeyHint")
      : t("agent.enterApiKey");

  const canApply =
    !!provider &&
    !!model.trim() &&
    (hasExistingKey || !!apiKey.trim()) &&
    (!isCustom ||
      (customName.trim() !== "" &&
        customBaseUrl.trim() !== "" &&
        customModels.length > 0 &&
        customModels.includes(model) &&
        normalizedOverrides.valid));

  const handleProviderChange = (value: string) => {
    setSuccessMessage(null);
    setRefreshError(null);
    setProvider(value);
    setApiKey("");
    if (value === NEW_CUSTOM) {
      fillCustomFields("", "", []);
      setModel("");
    } else if (isCustomProviderId(value)) {
      const cp = snapshot?.customProviders.find((entry) => entry.id === value);
      if (cp) {
        fillCustomFields(cp.name, cp.baseUrl, cp.models, cp.imageInput, cp.modelOverrides);
        setModel(
          snapshot?.provider === value && snapshot.model && cp.models.includes(snapshot.model)
            ? snapshot.model
            : (cp.models[0] ?? ""),
        );
      }
    } else {
      fillCustomFields("", "", []);
      setModel(snapshot?.model && snapshot.provider === value ? snapshot.model : "");
    }
  };

  const selectCatalogModel = (id: string) => {
    if (!customModels.includes(id)) {
      setCustomModels([...customModels, id]);
    }
    setModel(id);
  };

  const handleRefresh = async () => {
    if (isChatgpt) {
      if (!chatgptAccount) return;
      setRefreshing(true);
      setRefreshError(null);
      try {
        const ids = await chatgptRefreshModels();
        if (ids.length > 0 && !ids.includes(model)) {
          setModel(ids[0]);
        }
      } catch (err) {
        setRefreshError(invokeErrorMessage(err) || t("agent.refreshFailed"));
      } finally {
        setRefreshing(false);
      }
      return;
    }
    if (!customBaseUrl.trim()) return;
    if (!apiKey.trim() && !hasExistingKey && !isLocalBaseUrl(customBaseUrl)) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const ids = await listRemoteModels(customBaseUrl.trim(), apiKey.trim(), selectedCustom?.id);
      setCustomModels(ids);
      if (!ids.includes(model)) {
        setModel(ids[0] ?? "");
      }
    } catch (err) {
      setRefreshError(invokeErrorMessage(err) || t("agent.refreshFailed"));
    } finally {
      setRefreshing(false);
    }
  };

  const handleApply = async () => {
    if (!canApply) return;
    setSuccessMessage(null);
    try {
      if (isChatgpt) {
        await switchProvider(CHATGPT_PROVIDER_ID, model);
      } else if (isNewCustom) {
        const entry = await addCustomProvider(
          customName,
          customBaseUrl,
          apiKey,
          customModels,
          customImageInput,
          normalizedOverrides.overrides,
        );
        // Point at the created entry so a failed switch retries it instead of adding a duplicate.
        setProvider(entry.id);
        setApiKey("");
        await switchProvider(entry.id, model);
      } else if (selectedCustom) {
        const unchanged =
          customName === selectedCustom.name &&
          customBaseUrl === selectedCustom.baseUrl &&
          apiKey === "" &&
          sameModels(customModels, selectedCustom.models) &&
          customImageInput === selectedCustom.imageInput &&
          sameModelOverrides(normalizedOverrides.overrides, selectedCustom.modelOverrides);
        if (!unchanged) {
          await updateCustomProvider(
            selectedCustom.id,
            customName,
            customBaseUrl,
            apiKey,
            customModels,
            customImageInput,
            normalizedOverrides.overrides,
          );
        }
        await switchProvider(selectedCustom.id, model);
      } else {
        await save(provider, apiKey, model);
      }
      seededRef.current = false;
      setApiKey("");
      setSuccessMessage(t("agent.saved"));
      if (onClose) {
        setTimeout(() => onClose(), 800);
      }
    } catch {
      // error state is surfaced from the hook
    }
  };

  const handleDeleteConfirm = async () => {
    if (!selectedCustom) return;
    const deletedId = selectedCustom.id;
    setSuccessMessage(null);
    try {
      await deleteCustomProvider(deletedId);
      setDeleteOpen(false);
      setProvider(AGENT_PROVIDERS[0].id);
      setModel("");
      setApiKey("");
      fillCustomFields("", "", []);
      setSuccessMessage(t("agent.deletedCustom"));
    } catch {
      // error state is surfaced from the hook
    }
  };

  const handleChatgptLogin = async () => {
    setSuccessMessage(null);
    try {
      const account = await chatgptLogin();
      if (!model) setModel(account.models[0] ?? "");
    } catch {
      // error state is surfaced from the hook; cancelling is silent
    }
  };

  const handleChatgptLogout = async () => {
    setSuccessMessage(null);
    try {
      await chatgptLogout();
    } catch {
      // error state is surfaced from the hook
    }
  };

  const canRefresh = isChatgpt
    ? chatgptAccount !== null
    : isCustom &&
      customBaseUrl.trim() !== "" &&
      (apiKey.trim() !== "" || hasExistingKey || isLocalBaseUrl(customBaseUrl));

  return (
    <>
      {loading && (
        <p className="mb-3 text-xs text-muted-foreground">{t("agent.loading")}</p>
      )}

      <div className="space-y-3">
        <Field label={t("agent.provider")}>
          <Select value={provider} onValueChange={handleProviderChange} disabled={saving}>
            <SelectTrigger className="w-full" disabled={saving}>
              <SelectValue placeholder={t("agent.selectProvider")} />
            </SelectTrigger>
            <SelectContent className="w-[var(--radix-select-trigger-width)]">
              <SelectGroup>
                {AGENT_PROVIDERS.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    <span className="truncate">{entry.label}</span>
                  </SelectItem>
                ))}
              </SelectGroup>
              {snapshot && snapshot.customProviders.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>{t("agent.custom")}</SelectLabel>
                    {snapshot.customProviders.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        <span className="truncate">
                          {t("agent.customSuffix", { name: entry.name })}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
              <SelectSeparator />
              <SelectItem value={NEW_CUSTOM}>
                <Plus className="size-4" />
                {t("agent.addCustom")}
              </SelectItem>
            </SelectContent>
          </Select>
          {isNewCustom && (
            <p className="mt-1 text-xs text-muted-foreground">{t("agent.addCustomTitle")}</p>
          )}
        </Field>

        {isCustom && (
          <>
            <Field label={t("agent.name")}>
              <Input
                type="text"
                value={customName}
                onChange={(event) => setCustomName(event.target.value)}
                placeholder={t("agent.namePlaceholder")}
                className="w-full"
              />
            </Field>
            <Field label={t("agent.baseUrl")}>
              <Input
                type="text"
                value={customBaseUrl}
                onChange={(event) => setCustomBaseUrl(event.target.value)}
                placeholder={t("agent.baseUrlPlaceholder")}
                className="w-full"
              />
            </Field>
          </>
        )}

        {isChatgpt ? (
          <Field label={t("agent.chatgptAccount")}>
            {chatgptAccount ? (
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-sm">
                  {chatgptAccount.email
                    ? t("agent.chatgptSignedIn", { email: chatgptAccount.email })
                    : t("agent.chatgptSignedInNoEmail")}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleChatgptLogout()}
                  disabled={saving || signingIn}
                >
                  {t("agent.chatgptSignOut")}
                </Button>
              </div>
            ) : signingIn ? (
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                  {t("agent.chatgptSigningIn")}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void chatgptCancelLogin()}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                className="w-full"
                onClick={() => void handleChatgptLogin()}
                disabled={saving}
              >
                {t("agent.chatgptSignIn")}
              </Button>
            )}
            <p className="mt-1 text-xs text-muted-foreground">{t("agent.chatgptHint")}</p>
          </Field>
        ) : (
          <Field label={t("agent.apiKey")}>
            <Input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={apiKeyPlaceholder}
              className="w-full"
            />
            {hasExistingKey && !apiKey && (
              <p className="mt-1 text-xs text-muted-foreground">{t("agent.apiKeySavedHint")}</p>
            )}
          </Field>
        )}

        <Field label={t("agent.model")}>
          {isCustom ? (
            <div>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <ModelCombobox
                    models={customModels}
                    value={model}
                    disabled={saving}
                    onSelect={selectCatalogModel}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 shrink-0"
                  onClick={() => void handleRefresh()}
                  disabled={saving || refreshing || !canRefresh}
                >
                  {refreshing ? t("agent.refreshing") : t("agent.refreshModels")}
                </Button>
              </div>
              {refreshError && <p className="mt-1 text-xs text-destructive">{refreshError}</p>}
            </div>
          ) : isChatgpt ? (
            <div>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <ModelCombobox
                    models={chatgptModels}
                    value={model}
                    disabled={saving || !chatgptAccount}
                    onSelect={setModel}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 shrink-0"
                  onClick={() => void handleRefresh()}
                  disabled={saving || refreshing || !canRefresh}
                >
                  {refreshing ? t("agent.refreshing") : t("agent.refreshModels")}
                </Button>
              </div>
              {refreshError && <p className="mt-1 text-xs text-destructive">{refreshError}</p>}
            </div>
          ) : (
            <ModelCombobox
              models={catalogModels}
              value={model}
              placeholder={findProviderExample(provider) || t("agent.enterModelId")}
              disabled={saving}
              onSelect={setModel}
            />
          )}
        </Field>

        {isCustom && (
          <>
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-2">
                <Field label={t("agent.contextWindow")} htmlFor="agent-custom-context-window">
                  <Input
                    id="agent-custom-context-window"
                    type="text"
                    inputMode="numeric"
                    value={currentModelDraft?.contextWindow ?? ""}
                    onChange={(event) => updateCurrentModelLimit("contextWindow", event.target.value)}
                    placeholder={
                      autoContextWindow
                        ? t("agent.limitAutoValue", { value: String(autoContextWindow) })
                        : t("agent.limitAuto")
                    }
                    disabled={saving || !model}
                    className="w-full"
                  />
                </Field>
                <Field label={t("agent.maxTokens")} htmlFor="agent-custom-max-tokens">
                  <Input
                    id="agent-custom-max-tokens"
                    type="text"
                    inputMode="numeric"
                    value={currentModelDraft?.maxTokens ?? ""}
                    onChange={(event) => updateCurrentModelLimit("maxTokens", event.target.value)}
                    placeholder={
                      autoMaxTokens
                        ? t("agent.limitAutoValue", { value: String(autoMaxTokens) })
                        : t("agent.limitAuto")
                    }
                    disabled={saving || !model}
                    className="w-full"
                  />
                </Field>
              </div>
              {currentLimitErrorKey ? (
                <p className="text-2xs text-destructive">{t(currentLimitErrorKey)}</p>
              ) : (
                <p className="text-2xs text-muted-foreground/80">{t("agent.modelLimitsHint")}</p>
              )}
            </div>
            <label className="flex cursor-pointer select-none items-center justify-between gap-2 has-[:disabled]:cursor-not-allowed">
              <div className="min-w-0">
                <div className="text-xs font-medium text-muted-foreground">{t("agent.modelReasoning")}</div>
                <div className="text-2xs text-muted-foreground/80">
                  {catalogLimitHint?.reasoning && !currentReasoningChecked
                    ? t("agent.modelReasoningCatalogHint")
                    : t("agent.modelReasoningHint")}
                </div>
              </div>
              <Switch
                checked={currentReasoningChecked}
                disabled={saving || !model}
                onCheckedChange={updateCurrentModelReasoning}
              />
            </label>
            <label className="flex cursor-pointer select-none items-center justify-between gap-2 has-[:disabled]:cursor-not-allowed">
              <div className="min-w-0">
                <div className="text-xs font-medium text-muted-foreground">{t("agent.imageInput")}</div>
                <div className="text-2xs text-muted-foreground/80">{t("agent.imageInputHint")}</div>
              </div>
              <Switch
                checked={customImageInput}
                disabled={saving}
                onCheckedChange={setCustomImageInput}
              />
            </label>
          </>
        )}
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-destructive/50 bg-destructive/10 px-2 py-1 text-xs text-destructive">
          ⚠ {error}
        </div>
      )}
      {successMessage && (
        <div className="mt-3 rounded-lg border border-success/50 bg-success/10 px-2 py-1 text-xs text-success">
          ✓ {successMessage}
        </div>
      )}

      <div className="mt-5 flex items-center gap-2">
        {selectedCustom && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDeleteOpen(true)}
            disabled={saving}
            aria-label={t("agent.deleteCustom")}
          >
            <Trash2 className="mr-1 h-4 w-4" />
            {t("common.delete")}
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          {onClose && (
            <Button size="sm" variant="outline" onClick={onClose} disabled={saving}>
              {t("common.cancel")}
            </Button>
          )}
          <Button size="sm" onClick={() => void handleApply()} disabled={saving || !canApply}>
            {saving ? t("agent.saving") : t("agent.apply")}
          </Button>
        </div>
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agent.deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("agent.deleteConfirmDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void handleDeleteConfirm()}>
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <Label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

function ModelCombobox({
  models,
  value,
  placeholder,
  onSelect,
  disabled = false,
}: {
  models: string[];
  value: string;
  placeholder?: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const listModels = value && !models.includes(value) ? [value, ...models] : models;
  const canCreate = trimmed !== "" && !listModels.includes(trimmed);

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
      // Modal: it renders inside a Dialog, whose scroll lock would otherwise
      // swallow wheel events over the portalled (outside-the-dialog) list.
      modal
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={t("agent.model")}
          disabled={disabled}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          <span className={cn("min-w-0 truncate", !value && "text-muted-foreground")}>
            {value || placeholder || t("agent.enterModelId")}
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
                  <CheckIcon
                    className={cn("size-4", value === id ? "opacity-100" : "opacity-0")}
                  />
                  <span className="min-w-0 truncate font-mono text-xs">{id}</span>
                </CommandItem>
              ))}
              {canCreate && (
                <CommandItem
                  value={trimmed}
                  keywords={[trimmed]}
                  onSelect={() => pick(trimmed)}
                >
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
