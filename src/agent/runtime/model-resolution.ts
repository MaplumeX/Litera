import type { Api, Model } from "@earendil-works/pi-ai";

export interface RuntimeModelConfig {
  provider: string;
  model: string;
  api: string;
  baseUrl: string;
  contextWindow?: number;
  maxTokens?: number;
  /** Custom providers only: the user declared the model accepts images. */
  imageInput?: boolean;
  /** Custom providers only: explicit user/config reasoning capability override. */
  reasoning?: boolean;
}

export interface CatalogModelLimits {
  contextWindow: number;
  maxTokens: number;
}

export interface CatalogModelCapabilities extends CatalogModelLimits {
  api: Api;
  reasoning: boolean;
}

const DEFAULT_CUSTOM_CONTEXT_WINDOW = 128_000;
const DEFAULT_ANTHROPIC_MAX_TOKENS = 16_384;

const CUSTOM_OPENAI_COMPAT = {
  maxTokensField: "max_tokens" as const,
  supportsStore: false,
  supportsDeveloperRole: false,
};

function positiveLimit(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

type ModelCatalog = Record<string, Model<Api>>;

async function builtinCatalog(provider: string): Promise<ModelCatalog | null> {
  switch (provider) {
    case "anthropic": return (await import("@earendil-works/pi-ai/providers/anthropic.models")).ANTHROPIC_MODELS;
    case "openai":
    case "chatgpt": return (await import("@earendil-works/pi-ai/providers/openai.models")).OPENAI_MODELS;
    case "deepseek": return (await import("@earendil-works/pi-ai/providers/deepseek.models")).DEEPSEEK_MODELS;
    case "google": return (await import("@earendil-works/pi-ai/providers/google.models")).GOOGLE_MODELS;
    case "openrouter": return (await import("@earendil-works/pi-ai/providers/openrouter.models")).OPENROUTER_MODELS;
    case "groq": return (await import("@earendil-works/pi-ai/providers/groq.models")).GROQ_MODELS;
    case "mistral": return (await import("@earendil-works/pi-ai/providers/mistral.models")).MISTRAL_MODELS;
    case "xai": return (await import("@earendil-works/pi-ai/providers/xai.models")).XAI_MODELS;
    case "together": return (await import("@earendil-works/pi-ai/providers/together.models")).TOGETHER_MODELS;
    case "fireworks": return (await import("@earendil-works/pi-ai/providers/fireworks.models")).FIREWORKS_MODELS;
    default: return null;
  }
}

/** Lists the built-in catalog model ids for `provider`, in catalog order. Unknown providers yield []. */
export async function listBuiltinModelIds(provider: string): Promise<string[]> {
  const catalog = await builtinCatalog(provider);
  return catalog ? Object.keys(catalog) : [];
}

const FULL_CATALOG_PROVIDERS = ["anthropic", "openai", "deepseek", "google", "mistral", "xai", "openrouter", "groq", "together", "fireworks"] as const;
let fullCatalogPromise: Promise<Map<string, Model<Api>>> | null = null;

function fullCatalogIndex(): Promise<Map<string, Model<Api>>> {
  fullCatalogPromise ??= (async () => {
    const index = new Map<string, Model<Api>>();
    for (const provider of FULL_CATALOG_PROVIDERS) {
      const catalog = await builtinCatalog(provider);
      if (!catalog) continue;
      for (const model of Object.values(catalog)) {
        if (!index.has(model.id)) index.set(model.id, model);
      }
    }
    return index;
  })();
  return fullCatalogPromise;
}

async function lookupCatalogModel(modelId: string): Promise<Model<Api> | undefined> {
  const index = await fullCatalogIndex();
  const exact = index.get(modelId);
  if (exact) return exact;
  // Support gateway-prefixed ids like "openai/gpt-5" or "anthropic/claude-opus-4-5".
  const slash = modelId.lastIndexOf("/");
  if (slash !== -1) {
    const suffix = modelId.slice(slash + 1).trim();
    if (suffix.length >= 3) {
      return index.get(suffix);
    }
  }
  return undefined;
}

/** Look up built-in catalog capacity and reasoning metadata for a model id (for custom provider UI hints). */
export async function lookupCatalogModelCapabilities(modelId: string): Promise<CatalogModelCapabilities | null> {
  const trimmed = modelId.trim();
  if (!trimmed) return null;
  const match = await lookupCatalogModel(trimmed);
  if (!match) return null;
  return {
    contextWindow: match.contextWindow,
    maxTokens: match.maxTokens,
    api: match.api,
    reasoning: match.reasoning,
  };
}

/** Look up built-in catalog capacity metadata for a model id (for custom provider UI hints). */
export async function lookupCatalogModelLimits(modelId: string): Promise<CatalogModelLimits | null> {
  const match = await lookupCatalogModelCapabilities(modelId);
  if (!match) return null;
  return {
    contextWindow: match.contextWindow,
    maxTokens: match.maxTokens,
  };
}

/**
 * A ChatGPT plan model missing from the catalog. Provider stays `openai` so
 * pi-ai recognises the access token as a ChatGPT sign-in and drops the request
 * fields that flow rejects.
 */
function chatgptPlanModel(config: RuntimeModelConfig): Model<Api> {
  return {
    id: config.model,
    name: config.model,
    api: "openai-responses",
    provider: "openai",
    baseUrl: config.baseUrl.replace(/\/+$/, ""),
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000,
  };
}

export async function resolveRuntimeModel(config: RuntimeModelConfig): Promise<Model<Api>> {
  const catalog = await builtinCatalog(config.provider);
  if (catalog) {
    const resolved = catalog[config.model];
    if (resolved) return resolved;
    // The ChatGPT plan can list a model before the pi-ai catalog knows it.
    if (config.provider === "chatgpt") return chatgptPlanModel(config);
    throw new Error("当前提供商不支持所选模型");
  }
  if (!config.provider.startsWith("custom-")) {
    throw new Error("不支持的模型提供商");
  }
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  // A relay may serve a catalog id from a text-only backend: image input is
  // the user's declaration, never inherited from the catalog.
  const input: Model<Api>["input"] = config.imageInput ? ["text", "image"] : ["text"];
  const catalogModel = await lookupCatalogModel(config.model);
  const explicitContext = positiveLimit(config.contextWindow);
  const explicitMaxTokens = positiveLimit(config.maxTokens);

  // Same-API catalog hit: keep catalog protocol/reasoning capabilities, while
  // letting user-specified or probed limits and explicit reasoning overrides take precedence.
  if (catalogModel && catalogModel.api === config.api) {
    const contextWindow = explicitContext ?? catalogModel.contextWindow;
    const rawMaxTokens = explicitMaxTokens ?? catalogModel.maxTokens;
    const maxTokens = rawMaxTokens > 0 ? Math.min(rawMaxTokens, contextWindow) : 0;
    const reasoning = typeof config.reasoning === "boolean" ? config.reasoning : catalogModel.reasoning;
    const compat =
      config.api === "openai-completions"
        ? { ...CUSTOM_OPENAI_COMPAT, ...(catalogModel.compat as Record<string, unknown> | undefined) }
        : catalogModel.compat;
    return {
      ...catalogModel,
      id: config.model,
      name: config.model,
      provider: config.provider,
      baseUrl,
      reasoning,
      input,
      contextWindow,
      maxTokens,
      ...(compat ? { compat } : {}),
    } as Model<Api>;
  }

  // Cross-API catalog hit (e.g. claude-* or gpt-5 served through an
  // OpenAI-compatible relay) or unknown private model: never inherit wire
  // protocol or compat fields from another API; reuse capacity metadata when
  // unspecified and honor explicit user reasoning opt-in (defaulting to false
  // so legacy relays that reject `reasoning_effort` do not fail out of the box).
  const contextWindow =
    explicitContext ?? positiveLimit(catalogModel?.contextWindow) ?? DEFAULT_CUSTOM_CONTEXT_WINDOW;
  const resolvedMaxTokens = explicitMaxTokens ?? positiveLimit(catalogModel?.maxTokens);
  const maxTokens =
    resolvedMaxTokens !== undefined
      ? Math.min(resolvedMaxTokens, contextWindow)
      : config.api === "anthropic-messages"
        ? Math.min(DEFAULT_ANTHROPIC_MAX_TOKENS, Math.max(256, Math.floor(contextWindow / 4)))
        : 0;
  const reasoning = typeof config.reasoning === "boolean" ? config.reasoning : false;

  return {
    id: config.model,
    name: config.model,
    api: config.api as Api,
    provider: config.provider,
    baseUrl,
    reasoning,
    input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens,
    ...(config.api === "openai-completions" ? { compat: CUSTOM_OPENAI_COMPAT } : {}),
  } as Model<Api>;
}