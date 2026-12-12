// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentState, type AgentState } from "@/lib/agent-reducer";

let bridgeState: AgentState;
const readBookImageUrlMock = vi.fn(async (src: string) => `blob:${src}`);

vi.mock("@/lib/use-chat-bridge", () => ({
  useChatBridge: () => ({
    state: bridgeState,
    abort: vi.fn(),
    deleteSession: vi.fn(async () => {}),
    newSession: vi.fn(async () => {}),
    prompt: vi.fn(async () => ({ requestId: "r1", promptId: "p1" })),
    editPrompt: vi.fn(async () => ({ requestId: "r1", promptId: "p1" })),
    regeneratePrompt: vi.fn(async () => ({ requestId: "r1", promptId: "p1" })),
    renameSession: vi.fn(async () => {}),
    switchSession: vi.fn(async () => {}),
    updateSessionConfig: vi.fn(async () => {}),
    switchBranchAtAnchor: vi.fn(async () => {}),
    locateQuote: vi.fn(),
    readBookImageUrl: readBookImageUrlMock,
  }),
}));

vi.mock("@/lib/use-assistant-model-controls", () => ({
  useAssistantModelControls: () => ({
    configSnapshot: { configured: true, provider: "openai", model: "gpt-4o", customProviders: [] },
    thinkingLevel: "medium",
    customModels: [],
    handleModelSelect: vi.fn(),
    handleThinkingLevelChange: vi.fn(),
  }),
}));

import { ChatWorkspace } from "./ChatWorkspace";

function readyState(overrides: Partial<AgentState> = {}): AgentState {
  return {
    ...createAgentState("book-1"),
    status: "bookReady",
    sessionId: "session-1",
    sessions: [{ id: "session-1", title: "新会话", createdAt: "1", updatedAt: "1" }],
    ...overrides,
  };
}

beforeEach(() => {
  bridgeState = readyState();
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function messageWrappers(view: ReturnType<typeof render>): HTMLElement[] {
  const scroller = view.getByTestId("chat-message-scroll");
  return [...scroller.children].filter((node): node is HTMLElement =>
    node instanceof HTMLElement && node.textContent !== "",
  );
}

describe("ChatWorkspace offscreen visibility stability", () => {
  it("keeps chat-message-offscreen stable on prior messages when a new turn starts thinking and outputting", () => {
    bridgeState = readyState({
      messages: [
        { role: "user", content: "第一问" },
        { role: "assistant", content: "第一答" },
      ],
    });
    const view = render(<ChatWorkspace bookId="book-1" variant="workspace" />);
    const initial = messageWrappers(view);
    expect(initial[0].classList.contains("chat-message-offscreen")).toBe(true);
    expect(initial[1].classList.contains("chat-message-offscreen")).toBe(true);

    // User sends a new question: prior assistant message keeps the exact same class.
    bridgeState = readyState({
      status: "prompting",
      promptId: "p1",
      messages: [
        { role: "user", content: "第一问" },
        { role: "assistant", content: "第一答" },
        { role: "user", content: "第二问" },
      ],
    });
    view.rerender(<ChatWorkspace bookId="book-1" variant="workspace" />);
    const afterUserSend = messageWrappers(view);
    expect(afterUserSend[0].classList.contains("chat-message-offscreen")).toBe(true);
    expect(afterUserSend[1].classList.contains("chat-message-offscreen")).toBe(true);
    expect(afterUserSend[2].classList.contains("chat-message-offscreen")).toBe(true);

    // Agent starts thinking: prior assistant message STILL does not toggle class;
    // only the actively streaming assistant reply omits chat-message-offscreen.
    bridgeState = readyState({
      status: "prompting",
      promptId: "p1",
      messages: [
        { role: "user", content: "第一问" },
        { role: "assistant", content: "第一答" },
        { role: "user", content: "第二问" },
        { role: "assistant", content: "", blocks: [{ type: "thinking", text: "正在思考…" }] },
      ],
    });
    view.rerender(<ChatWorkspace bookId="book-1" variant="workspace" />);
    const whileThinking = messageWrappers(view);
    expect(whileThinking[0].classList.contains("chat-message-offscreen")).toBe(true);
    expect(whileThinking[1].classList.contains("chat-message-offscreen")).toBe(true);
    expect(whileThinking[2].classList.contains("chat-message-offscreen")).toBe(true);
    expect(whileThinking[3].classList.contains("chat-message-offscreen")).toBe(false);

    // Streaming finishes: the completed reply receives chat-message-offscreen while onscreen.
    bridgeState = readyState({
      status: "bookReady",
      promptId: null,
      messages: [
        { role: "user", content: "第一问" },
        { role: "assistant", content: "第一答" },
        { role: "user", content: "第二问" },
        { role: "assistant", content: "第二答", blocks: [{ type: "text", text: "第二答" }] },
      ],
    });
    view.rerender(<ChatWorkspace bookId="book-1" variant="workspace" />);
    const settled = messageWrappers(view);
    expect(settled[3].classList.contains("chat-message-offscreen")).toBe(true);
  });

  it("wires readBookImageUrl into BookImageContext so Q&A replies can render inline book figures", async () => {
    readBookImageUrlMock.mockClear();
    bridgeState = readyState({
      messages: [
        { role: "user", content: "展示这张图" },
        {
          role: "assistant",
          content: "原图如下：\n\n![图 1 核心架构](book-image:OPS/images/arch.png)",
        },
      ],
    });
    const view = render(<ChatWorkspace bookId="book-1" variant="workspace" />);
    const img = await view.findByAltText("图 1 核心架构");
    expect(img.getAttribute("src")).toBe("blob:OPS/images/arch.png");
    expect(readBookImageUrlMock).toHaveBeenCalledWith("OPS/images/arch.png");
  });
});
