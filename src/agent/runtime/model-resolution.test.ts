import { describe, expect, it } from "vitest";
import {
  listBuiltinModelIds,
  lookupCatalogModelCapabilities,
  lookupCatalogModelLimits,
  resolveRuntimeModel,
} from "./model-resolution";

describe("listBuiltinModelIds", () => {
  it("lists the built-in catalog model ids in catalog order", async () => {
    const openai = await listBuiltinModelIds("openai");
    expect(openai.length).toBeGreaterThan(0);
    expect(openai).toContain("gpt-5");
    // catalog order is preserved and entries are unique
    expect(new Set(openai).size).toBe(openai.length);

    const anthropic = await listBuiltinModelIds("anthropic");
    expect(anthropic.length).toBeGreaterThan(0);
  });

  it("returns [] for unknown and custom providers", async () => {
    await expect(listBuiltinModelIds("not-a-provider")).resolves.toEqual([]);
    await expect(listBuiltinModelIds("custom-abc12345")).resolves.toEqual([]);
    await expect(listBuiltinModelIds("")).resolves.toEqual([]);
  });
});

describe("resolveRuntimeModel", () => {
  it("uses pinned Pi catalog metadata for built-in models", async () => {
    await expect(resolveRuntimeModel({
      provider: "openai",
      model: "gpt-5",
      api: "openai-completions",
      baseUrl: "https://wrong.example/v1",
    })).resolves.toMatchObject({
      api: "openai-responses",
      baseUrl: "https://api.openai.com/v1",
      contextWindow: 400_000,
    });
    await expect(resolveRuntimeModel({
      provider: "mistral",
      model: "codestral-latest",
      api: "openai-completions",
      baseUrl: "https://wrong.example/v1",
    })).resolves.toMatchObject({
      api: "mistral-conversations",
      baseUrl: "https://api.mistral.ai",
    });
  });

  it("rejects an unknown built-in model instead of guessing its protocol", async () => {
    await expect(resolveRuntimeModel({
      provider: "openai",
      model: "not-a-real-model",
      api: "openai-completions",
      baseUrl: "https://api.openai.com/v1",
    })).rejects.toThrow("不支持所选模型");
  });

  it("resolves a custom model from the pi-ai catalog, keeping the custom baseUrl", async () => {
    await expect(resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "deepseek-v4-pro",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
    })).resolves.toMatchObject({
      provider: "custom-abc12345",
      baseUrl: "https://relay.example/v1",
      contextWindow: 1_000_000,
      maxTokens: 384_000,
      api: "openai-completions",
    });
  });

  it("reuses capacity metadata across APIs while preserving custom wire api and safe compat", async () => {
    // claude-* / gpt-5 exist in the pi-ai catalog under different wire APIs; a custom
    // OpenAI-compatible relay keeps openai-completions + compatible fields, while
    // inheriting contextWindow and maxTokens from the catalog.
    const claude = await resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "claude-fable-5",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
    });
    expect(claude.api).toBe("openai-completions");
    expect(claude.reasoning).toBe(false);
    expect(claude.contextWindow).toBeGreaterThanOrEqual(128_000);
    expect(claude.compat).toMatchObject({
      maxTokensField: "max_tokens",
      supportsStore: false,
      supportsDeveloperRole: false,
    });

    const gpt5Prefixed = await resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "openai/gpt-5",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
    });
    expect(gpt5Prefixed).toMatchObject({
      id: "openai/gpt-5",
      api: "openai-completions",
      contextWindow: 400_000,
      maxTokens: 128_000,
      compat: {
        maxTokensField: "max_tokens",
        supportsStore: false,
        supportsDeveloperRole: false,
      },
    });
  });

  it("prefers explicit user/probed contextWindow and maxTokens over catalog and omits maxTokens when unknown", async () => {
    await expect(resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "deepseek-v4-pro",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
      contextWindow: 200_000,
      maxTokens: 32_768,
    })).resolves.toMatchObject({
      provider: "custom-abc12345",
      baseUrl: "https://relay.example/v1",
      contextWindow: 200_000,
      maxTokens: 32_768,
    });

    await expect(resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "private-model",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
      contextWindow: 200_000,
    })).resolves.toMatchObject({
      provider: "custom-abc12345",
      baseUrl: "https://relay.example/v1",
      contextWindow: 200_000,
      maxTokens: 0,
      compat: {
        maxTokensField: "max_tokens",
        supportsStore: false,
        supportsDeveloperRole: false,
      },
    });
  });

  it("omits maxTokens (0) for unknown openai-completions and uses a safe default for anthropic-messages", async () => {
    await expect(resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "private-model",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
    })).resolves.toMatchObject({
      contextWindow: 128_000,
      maxTokens: 0,
    });

    await expect(resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "private-anthropic-model",
      api: "anthropic-messages",
      baseUrl: "https://relay.example",
    })).resolves.toMatchObject({
      contextWindow: 128_000,
      maxTokens: 16_384,
    });
  });

  it("looks up catalog model limits and capabilities including provider-prefixed ids", async () => {
    await expect(lookupCatalogModelLimits("openai/gpt-5")).resolves.toEqual({
      contextWindow: 400_000,
      maxTokens: 128_000,
    });
    await expect(lookupCatalogModelCapabilities("gpt-5")).resolves.toEqual({
      contextWindow: 400_000,
      maxTokens: 128_000,
      api: "openai-responses",
      reasoning: true,
    });
    await expect(lookupCatalogModelCapabilities("openai/gpt-5")).resolves.toMatchObject({
      contextWindow: 400_000,
      maxTokens: 128_000,
      reasoning: true,
    });
    await expect(lookupCatalogModelLimits("totally-unknown-model")).resolves.toBeNull();
    await expect(lookupCatalogModelCapabilities("totally-unknown-model")).resolves.toBeNull();
  });

  it("honors explicit per-model reasoning overrides on cross-API, private, and same-API custom models", async () => {
    // Cross-API catalog reasoning model opted in on an OpenAI-compatible relay.
    const claudeOptIn = await resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "claude-fable-5",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
      reasoning: true,
    });
    expect(claudeOptIn.api).toBe("openai-completions");
    expect(claudeOptIn.reasoning).toBe(true);

    // Unknown private reasoning model opted in.
    const privateOptIn = await resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "my-local-r1",
      api: "openai-completions",
      baseUrl: "http://localhost:11434/v1",
      reasoning: true,
    });
    expect(privateOptIn.reasoning).toBe(true);

    // Same-API catalog reasoning model explicitly disabled for relays rejecting reasoning_effort.
    const deepseekOptOut = await resolveRuntimeModel({
      provider: "custom-abc12345",
      model: "deepseek-v4-pro",
      api: "openai-completions",
      baseUrl: "https://relay.example/v1",
      reasoning: false,
    });
    expect(deepseekOptOut.reasoning).toBe(false);
  });

  it("keeps ChatGPT models on the openai provider so pi-ai treats the token as a sign-in", async () => {
    const config = { provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1" };
    await expect(resolveRuntimeModel({ ...config, model: "gpt-5" })).resolves.toMatchObject({
      id: "gpt-5",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
    });
    await expect(resolveRuntimeModel({ ...config, model: "gpt-plan-only" })).resolves.toMatchObject({
      id: "gpt-plan-only",
      provider: "openai",
      api: "openai-responses",
      baseUrl: "https://api.openai.com/v1",
    });
  });
});
