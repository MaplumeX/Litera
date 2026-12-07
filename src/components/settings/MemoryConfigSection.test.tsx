// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfigSnapshot } from "@/types/agent-config";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverStub);
Element.prototype.scrollIntoView = vi.fn();
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();

const hook = {
  snapshot: null as AgentConfigSnapshot | null,
  load: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  addCustomProvider: vi.fn(async () => ({})),
  updateCustomProvider: vi.fn(async () => ({})),
  deleteCustomProvider: vi.fn(async () => {}),
  switchProvider: vi.fn(async () => {}),
  setThinkingLevel: vi.fn(async () => {}),
  saveMemoryConfig: vi.fn(async () => {}),
  listRemoteModels: vi.fn(async () => []),
  chatgptLogin: vi.fn(async () => ({ email: null, models: [] })),
  chatgptCancelLogin: vi.fn(async () => {}),
  chatgptLogout: vi.fn(async () => {}),
  loading: false,
  saving: false,
  signingIn: false,
  error: null as string | null,
};

vi.mock("@/lib/use-agent-config", () => ({
  useAgentConfig: () => hook,
}));

vi.mock("@/agent/runtime/model-resolution", () => ({
  listBuiltinModelIds: vi.fn(async (provider: string) =>
    provider === "openai" ? ["gpt-4o", "gpt-4o-mini"] : ["claude-opus-4-5", "claude-haiku-4-5"],
  ),
}));

import { MemoryConfigSection } from "./MemoryConfigSection";

const baseSnapshot: AgentConfigSnapshot = {
  configured: true,
  provider: "anthropic",
  model: "claude-opus-4-5",
  hasApiKey: true,
  providersWithKey: ["anthropic", "openai"],
  customProviders: [
    {
      id: "custom-local",
      name: "Ollama",
      baseUrl: "http://localhost:11434/v1",
      models: ["qwen2.5", "llama3.2"],
      hasApiKey: true,
      imageInput: false,
    },
  ],
  thinkingLevel: "high",
};

beforeEach(() => {
  hook.snapshot = { ...baseSnapshot };
  hook.error = null;
  hook.saving = false;
  hook.load.mockClear();
  hook.saveMemoryConfig.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("MemoryConfigSection", () => {
  it("defaults to following main model and allows overriding thinking level alone", async () => {
    const view = render(<MemoryConfigSection />);
    expect(hook.load).toHaveBeenCalledTimes(1);

    const saveBtn = view.getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Open thinking level select and pick "low" while keeping provider on follow-main.
    fireEvent.click(view.getByRole("combobox", { name: "思考强度" }));
    fireEvent.click(await view.findByRole("option", { name: "low" }));

    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);

    await waitFor(() =>
      expect(hook.saveMemoryConfig).toHaveBeenCalledWith({
        provider: null,
        model: null,
        thinkingLevel: "low",
      }),
    );
  });

  it("allows choosing an independent custom provider, model, and thinking level", async () => {
    const view = render(<MemoryConfigSection />);

    fireEvent.click(view.getByRole("combobox", { name: "提供商" }));
    fireEvent.click(await view.findByRole("option", { name: "Ollama (自定义)" }));

    // Model combobox appears and defaults to first model of the custom provider.
    const modelCombo = view.getByRole("combobox", { name: "模型" });
    expect(modelCombo.textContent).toContain("qwen2.5");

    fireEvent.click(modelCombo);
    fireEvent.click(await view.findByText("llama3.2"));

    fireEvent.click(view.getByRole("combobox", { name: "思考强度" }));
    fireEvent.click(await view.findByRole("option", { name: "off" }));

    fireEvent.click(view.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(hook.saveMemoryConfig).toHaveBeenCalledWith({
        provider: "custom-local",
        model: "llama3.2",
        thinkingLevel: "off",
      }),
    );
  });

  it("resets an existing override back to following the main model", async () => {
    hook.snapshot = {
      ...baseSnapshot,
      memoryConfig: {
        provider: "openai",
        model: "gpt-4o-mini",
        thinkingLevel: "low",
      },
    };
    const view = render(<MemoryConfigSection />);

    const resetBtn = view.getByRole("button", { name: "恢复跟随主模型" }) as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(false);
    fireEvent.click(resetBtn);

    fireEvent.click(view.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(hook.saveMemoryConfig).toHaveBeenCalledWith({
        provider: null,
        model: null,
        thinkingLevel: null,
      }),
    );
  });

  it("warns and blocks saving when the saved memory provider is no longer available", async () => {
    hook.snapshot = {
      ...baseSnapshot,
      memoryConfig: {
        provider: "chatgpt",
        model: "gpt-6.1-sol",
        thinkingLevel: "low",
      },
      chatgptAccount: null,
    };
    const view = render(<MemoryConfigSection />);

    expect(view.getByText(/当前所选提供商已失效或未登录/)).toBeTruthy();

    // Changing thinking level alone should still keep Save disabled until provider is fixed or reset.
    fireEvent.click(view.getByRole("combobox", { name: "思考强度" }));
    fireEvent.click(await view.findByRole("option", { name: "off" }));
    expect((view.getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
