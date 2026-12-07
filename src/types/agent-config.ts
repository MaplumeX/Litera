/** Optional per-model limits and capability overrides for a single custom model. */
export interface CustomModelLimits {
  contextWindow?: number;
  maxTokens?: number;
  /** User-declared reasoning capability override for this custom model. */
  reasoning?: boolean;
}

/** A custom OpenAI-compatible provider entry listed in the settings dialog. */
export interface CustomProviderEntry {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
  hasApiKey: boolean;
  /** The user declared the provider's models accept image input. */
  imageInput: boolean;
  /** User-specified per-model context window / max output overrides, keyed by model id. */
  modelOverrides?: Record<string, CustomModelLimits>;
  /** Probed per-model limits from `/models`, keyed by model id (used as UI placeholder hints). */
  probedLimits?: Record<string, CustomModelLimits>;
}

/** The ChatGPT account signed in on this device. */
export interface ChatgptAccount {
  email: string | null;
  /** Model slugs the plan offers, as listed at sign-in; empty when unknown. */
  models: string[];
}

/** Optional independent model / thinking-level configuration for background Reading Memory. */
export interface MemoryConfigSnapshot {
  provider?: string;
  model?: string;
  thinkingLevel?: string;
}

/** Snapshot of the agent configuration returned by `get_agent_config`. */
export interface AgentConfigSnapshot {
  configured: boolean;
  provider: string | null;
  model: string | null;
  hasApiKey: boolean;
  /** Built-in providers with a saved API key, including inactive ones. */
  providersWithKey: string[];
  customProviders: CustomProviderEntry[];
  thinkingLevel: string;
  chatgptAccount?: ChatgptAccount | null;
  memoryConfig?: MemoryConfigSnapshot;
}

/** Built-in provider backed by Sign in with ChatGPT instead of an API key. */
export const CHATGPT_PROVIDER_ID = "chatgpt";

/** Returns true when `id` is a custom provider (prefixes `custom-`). */
export function isCustomProviderId(id: string): boolean {
  return id.startsWith("custom-");
}

/** A built-in provider entry shown in the settings dropdown. */
export interface AgentProviderEntry {
  id: string;
  label: string;
  exampleModel: string;
}

/** Common api_key-type providers extracted from the pi-ai catalog. */
export const AGENT_PROVIDERS: AgentProviderEntry[] = [
  { id: "anthropic", label: "Anthropic", exampleModel: "claude-opus-4-5" },
  { id: "openai", label: "OpenAI", exampleModel: "gpt-4o" },
  { id: CHATGPT_PROVIDER_ID, label: "ChatGPT", exampleModel: "gpt-6.1-sol" },
  { id: "deepseek", label: "DeepSeek", exampleModel: "deepseek-v4-pro" },
  { id: "google", label: "Google", exampleModel: "gemini-2.5-pro" },
  { id: "openrouter", label: "OpenRouter", exampleModel: "~anthropic/claude-opus-latest" },
  { id: "groq", label: "Groq", exampleModel: "llama-3.3-70b-versatile" },
  { id: "mistral", label: "Mistral", exampleModel: "mistral-large-latest" },
  { id: "xai", label: "xAI", exampleModel: "grok-4.3" },
  { id: "together", label: "Together", exampleModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  { id: "fireworks", label: "Fireworks", exampleModel: "accounts/fireworks/models/deepseek-v4-pro" },
];

/** Returns the example model id for a provider, or an empty string if unknown. */
export function findProviderExample(providerId: string): string {
  return AGENT_PROVIDERS.find((p) => p.id === providerId)?.exampleModel ?? "";
}
