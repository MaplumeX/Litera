import { describe, expect, it } from "vitest";
import { activeBranch, applyActiveStepRevisions, branchLeafId, branchNavigation, contextBranch, convertPiContextToLlm, decodeGuide, decodePiSession, decodeStepRevision, GUIDE_BOOK_MEMORY, GUIDE_MEMORY, guidedTurnRecords, guidedTurns, guideMemorySnapshot, guideRecapChapters, guideSpineRuns, isGuideMemoryEntry, isOffSpineEntry, isSideThreadEntry, isStepRevisionEntry, ORIGINAL_STEP_REVISION_ID, pendingReaderFocusDelta, piContextMessages, piSideThreadContextMessages, resolveGuideRunForAnchor, ROOT_SIDE_THREAD_KEY, sessionConfig, sessionSummary, sideThreadBranchLeafId, sideThreadContextEntries, sideThreadSnapshots, stepRevisionContextEntries, stepRevisionSnapshots, visibleMessageEntries, visibleMessages } from "./pi-session";
import type { PiSessionEntry } from "./pi-session";

const timestamp = "2026-08-14T00:00:00Z";
const ts = (n: number) => new Date(Date.parse(timestamp) + n * 1000).toISOString();
const entry = (id: string, parentId: string | null, role: "user" | "assistant", text: string, time?: number) => ({ type: "message", id, parentId, timestamp: time === undefined ? timestamp : ts(time), message: { role, content: [{ type: "text", text }], timestamp: 1 } });
const configEntry = (id: string, parentId: string | null, fields: Record<string, unknown>) => ({ type: "session_config", id, parentId, timestamp, ...fields });
const makeSession = (entries: unknown[], leafId: string) => decodePiSession({ header: { type: "session", version: 3, id: "s", timestamp, cwd: "" }, entries, leafId });

// Fork fixture helper: the edit flow repoints leafId to the edited
// message's parent, so the new first user message hangs below the same
// ancestor as the edited one (the session root for the first turn).
const fork = (id: string, parentId: string | null, text: string, time = 0) => ({ type: "message", id, parentId, timestamp: ts(time), message: { role: "user" as const, content: [{ type: "text", text }], timestamp: 1 } });

describe("branchNavigation", () => {
  it("returns an empty map for a single-line session without forks", () => {
    const session = makeSession([
      entry("u1", null, "user", "first question"),
      entry("a1", "u1", "assistant", "answer"),
      entry("u2", "a1", "user", "second question"),
      entry("a2", "u2", "assistant", "answer two"),
    ], "a2");
    expect(branchNavigation(session).size).toBe(0);
  });

  it("exposes both anchors after one edit, with activeIndex on the new branch", () => {
    const session = makeSession([
      entry("u1", null, "user", "original question"),
      entry("a1", "u1", "assistant", "old answer"),
      fork("u1b", null, "edited question", 10),
    ], "u1b");
    const nav = branchNavigation(session);
    expect([...nav.keys()].sort()).toEqual(["u1", "u1b"]);
    const info = nav.get("u1")!;
    expect(nav.get("u1b")).toBe(info);
    expect(info.options.map((option) => option.anchorId)).toEqual(["u1", "u1b"]);
    expect(info.options.map((option) => option.preview)).toEqual(["original question", "edited question"]);
    expect(info.activeIndex).toBe(1);
    // The same tree with the leaf on the old branch reports the old index.
    const oldBranch = branchNavigation(makeSession(session.entries, "a1"));
    expect(oldBranch.get("u1")!.activeIndex).toBe(0);
  });

  it("handles a mid-conversation fork (editIndex 2)", () => {
    const session = makeSession([
      entry("u1", null, "user", "q1"),
      entry("a1", "u1", "assistant", "a1 answer"),
      entry("u2", "a1", "user", "q2"),
      entry("a2", "u2", "assistant", "a2 answer"),
      fork("u2b", "a1", "edited q2", 20),
    ], "u2b");
    const nav = branchNavigation(session);
    expect(nav.size).toBe(2);
    const info = nav.get("u2")!;
    expect(nav.get("u2b")).toBe(info);
    expect(info.options.map((option) => option.anchorId)).toEqual(["u2", "u2b"]);
    expect(info.activeIndex).toBe(1);
    // Earlier turns are untouched.
    expect(nav.has("u1")).toBe(false);
  });

  it("orders options by first-user-message timestamp after two edits", () => {
    const session = makeSession([
      entry("u1", null, "user", "first"),
      entry("a1", "u1", "assistant", "answer one"),
      fork("u1c", null, "third branch", 30),
      fork("u1b", null, "second branch", 20),
    ], "u1b");
    const info = branchNavigation(session).get("u1")!;
    expect(info.options.map((option) => option.anchorId)).toEqual(["u1", "u1b", "u1c"]);
    expect(info.activeIndex).toBe(1);
  });

  it("orders a three-branch fork by timestamp and tracks the active branch", () => {
    const session = makeSession([
      entry("u1", null, "user", "original"),
      entry("a1", "u1", "assistant", "old answer"),
      fork("u1b", null, "second try", 10),
      fork("u1c", null, "third try", 20),
    ], "u1c");
    const info = branchNavigation(session).get("u1")!;
    expect(info.options).toHaveLength(3);
    expect(info.options.map((option) => option.anchorId)).toEqual(["u1", "u1b", "u1c"]);
    expect(info.activeIndex).toBe(2);
  });

  it("keeps independent forks independent", () => {
    const session = makeSession([
      entry("u1", null, "user", "q1"),
      entry("a1", "u1", "assistant", "a1"),
      entry("u2", "a1", "user", "q2"),
      entry("a2", "u2", "assistant", "a2"),
      fork("u2b", "a1", "edited q2", 10),
      fork("u1b", null, "edited q1", 20),
    ], "u1b");
    const nav = branchNavigation(session);
    expect(nav.size).toBe(4);
    const turnOne = nav.get("u1")!;
    expect(turnOne.options.map((option) => option.anchorId)).toEqual(["u1", "u1b"]);
    expect(turnOne.activeIndex).toBe(1);
    const turnTwo = nav.get("u2")!;
    expect(turnTwo.options.map((option) => option.anchorId)).toEqual(["u2", "u2b"]);
    // The active leaf is on the turn-one fork, so turn two's fork has no
    // active member: -1 fallback (its anchors are not visible at all).
    expect(turnTwo.activeIndex).toBe(-1);
  });

  it("resolves the active index against the full branch when a compaction is present", () => {
    const session = makeSession([
      entry("u1", null, "user", "q1"),
      entry("a1", "u1", "assistant", "a1"),
      { type: "compaction", id: "cmp", parentId: "a1", timestamp: ts(5), summary: "sum", firstKeptEntryId: "a1" },
      entry("u2", "cmp", "user", "q2"),
      entry("a2", "u2", "assistant", "a2"),
      fork("u2b", "cmp", "edited q2", 10),
    ], "u2b");
    const nav = branchNavigation(session);
    expect(activeBranch(session).map((item) => item.id)).toEqual(["u1", "a1", "cmp", "u2b"]);
    expect(contextBranch(session).map((item) => item.id)).toEqual(["cmp", "a1", "u2b"]);
    const info = nav.get("u2")!;
    expect(info.options.map((option) => option.anchorId)).toEqual(["u2", "u2b"]);
    expect(info.activeIndex).toBe(1);
  });

  it("truncates long branch previews", () => {
    const long = "这是一个非常非常长的用户消息内容，用来验证分支预览会被截断处理，避免在切换器界面中溢出显示不完。";
    const session = makeSession([
      entry("u1", null, "user", long),
      entry("a1", "u1", "assistant", "ok"),
      fork("u1b", null, long, 10),
    ], "u1b");
    const info = branchNavigation(session).get("u1")!;
    expect(info.options[0].preview.length).toBeLessThanOrEqual(41);
    expect(info.options[0].preview.endsWith("…")).toBe(true);
  });

  it("exposes assistant-level forks on assistant anchors without forking the user message", () => {
    const session = makeSession([
      entry("u1", null, "user", "same question", 1),
      entry("a1", "u1", "assistant", "first answer", 2),
      entry("a1b", "u1", "assistant", "second answer", 10),
    ], "a1b");
    const nav = branchNavigation(session);
    expect(nav.has("u1")).toBe(false);
    const info = nav.get("a1")!;
    expect(nav.get("a1b")).toBe(info);
    expect(info.options.map((option) => option.anchorId)).toEqual(["a1", "a1b"]);
    expect(info.activeIndex).toBe(1);
  });

  it("suppresses inactive empty failed assistant attempts when retrying", () => {
    const emptyError = (id: string, parentId: string, time: number) => ({
      type: "message",
      id,
      parentId,
      timestamp: ts(time),
      message: { role: "assistant", content: [], stopReason: "error", errorMessage: "模型服务暂时不可用，请稍后重试", timestamp: time },
    });
    // Empty error -> retry -> success: no branch switcher at all.
    const recovered = makeSession([
      entry("u1", null, "user", "q", 1),
      emptyError("a1", "u1", 2),
      entry("a2", "u1", "assistant", "recovered answer", 5),
    ], "a2");
    expect(branchNavigation(recovered).size).toBe(0);

    // Empty error -> retry -> empty error again: still no branch switcher.
    const repeatedError = makeSession([
      entry("u1", null, "user", "q", 1),
      emptyError("a1", "u1", 2),
      emptyError("a2", "u1", 5),
    ], "a2");
    expect(branchNavigation(repeatedError).size).toBe(0);

    // Success -> regenerate -> empty error (active): keep both so the user can switch back.
    const failedRegen = makeSession([
      entry("u1", null, "user", "q", 1),
      entry("a1", "u1", "assistant", "good answer", 2),
      emptyError("a2", "u1", 5),
    ], "a2");
    const failedInfo = branchNavigation(failedRegen).get("a2")!;
    expect(failedInfo.options.map((option) => option.anchorId)).toEqual(["a1", "a2"]);
    expect(failedInfo.activeIndex).toBe(1);

    // Success -> empty error -> retry -> success: dead error is hidden, showing 2/2 not 3/3.
    const afterSecondSuccess = makeSession([
      entry("u1", null, "user", "q", 1),
      entry("a1", "u1", "assistant", "good answer", 2),
      emptyError("a2", "u1", 5),
      entry("a3", "u1", "assistant", "better answer", 8),
    ], "a3");
    const info = branchNavigation(afterSecondSuccess).get("a3")!;
    expect(info.options.map((option) => option.anchorId)).toEqual(["a1", "a3"]);
    expect(info.activeIndex).toBe(1);
  });

  it("keeps a failed assistant attempt as a branch when it produced partial text", () => {
    const session = makeSession([
      entry("u1", null, "user", "q", 1),
      { type: "message", id: "a1", parentId: "u1", timestamp: ts(2), message: { role: "assistant", content: [{ type: "text", text: "partial output" }], stopReason: "error", timestamp: 2 } },
      entry("a2", "u1", "assistant", "full output", 5),
    ], "a2");
    const info = branchNavigation(session).get("a2")!;
    expect(info.options.map((option) => option.anchorId)).toEqual(["a1", "a2"]);
    expect(info.activeIndex).toBe(1);
  });

  it("does not treat tool-loop continuation entries as sibling assistant forks", () => {
    const session = makeSession([
      entry("u1", null, "user", "q", 1),
      { type: "message", id: "a1", parentId: "u1", timestamp: ts(2), message: { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "get_toc", arguments: {} }], timestamp: 2 } },
      { type: "message", id: "r1", parentId: "a1", timestamp: ts(3), message: { role: "toolResult", toolCallId: "c1", toolName: "get_toc", content: [{ type: "text", text: "[]" }], isError: false, timestamp: 3 } },
      entry("a2", "r1", "assistant", "final answer", 4),
    ], "a2");
    expect(branchNavigation(session).size).toBe(0);
  });

  it("suppresses legacy identical-text user forks whose only outcome was an empty error", () => {
    const session = makeSession([
      entry("u1", null, "user", "same question", 1),
      { type: "message", id: "a1", parentId: "u1", timestamp: ts(2), message: { role: "assistant", content: [], stopReason: "error", timestamp: 2 } },
      fork("u1b", null, "same question", 5),
      entry("a1b", "u1b", "assistant", "good answer", 6),
    ], "a1b");
    expect(branchNavigation(session).size).toBe(0);

    // Genuinely edited questions are still kept even if the old one errored.
    const edited = makeSession([
      entry("u1", null, "user", "original question", 1),
      { type: "message", id: "a1", parentId: "u1", timestamp: ts(2), message: { role: "assistant", content: [], stopReason: "error", timestamp: 2 } },
      fork("u1b", null, "edited question", 5),
      entry("a1b", "u1b", "assistant", "good answer", 6),
    ], "a1b");
    expect(branchNavigation(edited).get("u1b")?.options.map((option) => option.anchorId)).toEqual(["u1", "u1b"]);
  });

  it("suppresses superseded or retried uncommitted guided attempts from branchNavigation even with partial text", () => {
    const guidedBase = makeSession([], null);
    guidedBase.header.kind = "guided";

    // Case 1: Continue superseded an aborted guided attempt with partial text (user-level fork).
    const superseded: DecodedPiSession = {
      ...guidedBase,
      entries: [
        { ...entry("u1", null, "user", "继续带读", 1), guideRequest: {} },
        { type: "message", id: "a1", parentId: "u1", timestamp: ts(2), message: { role: "assistant", content: [{ type: "text", text: "半截中断内容" }], stopReason: "aborted", timestamp: 2 } },
        { ...entry("u2", null, "user", "带读：第二章", 5), guideRequest: {} },
        { type: "message", id: "tr2", parentId: "u2", timestamp: ts(6), message: { role: "toolResult", toolCallId: "t2", toolName: "guide_step", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 6 }, guide: { from: { chapterIndex: 1, block: 0 }, to: { chapterIndex: 1, block: 1 } } },
        entry("a2", "tr2", "assistant", "第二章完整讲解", 7),
      ],
      leafId: "a2",
    };
    expect(branchNavigation(superseded).size).toBe(0);

    // Case 2: Retry replaced an aborted guided assistant with partial text (assistant-level fork).
    const retried: DecodedPiSession = {
      ...guidedBase,
      entries: [
        { ...entry("u1", null, "user", "继续带读", 1), guideRequest: {} },
        { type: "message", id: "a1-abort", parentId: "u1", timestamp: ts(2), message: { role: "assistant", content: [{ type: "text", text: "半截中断内容" }], stopReason: "aborted", timestamp: 2 } },
        { type: "message", id: "tr2", parentId: "u1", timestamp: ts(5), message: { role: "toolResult", toolCallId: "t2", toolName: "guide_step", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 5 }, guide: { from: { chapterIndex: 1, block: 0 }, to: { chapterIndex: 1, block: 1 } } },
        entry("a2", "tr2", "assistant", "第二章完整讲解", 6),
      ],
      leafId: "a2",
    };
    expect(branchNavigation(retried).size).toBe(0);
  });
});

describe("branchLeafId", () => {
  it("returns the entry id when the anchor has no children", () => {
    const session = makeSession([entry("u1", null, "user", "q")], "u1");
    expect(branchLeafId(session, "u1")).toBe("u1");
  });

  it("walks a linear chain to the deepest leaf", () => {
    const session = makeSession([
      entry("u1", null, "user", "q"),
      entry("a1", "u1", "assistant", "a"),
      entry("u2", "a1", "user", "q2"),
      entry("a2", "u2", "assistant", "a2"),
    ], "a2");
    expect(branchLeafId(session, "u1")).toBe("a2");
    expect(branchLeafId(session, "u2")).toBe("a2");
    expect(branchLeafId(session, "a1")).toBe("a2");
  });

  it("follows the latest-timestamp child at a fork", () => {
    const session = makeSession([
      entry("u1", null, "user", "q"),
      entry("a1", "u1", "assistant", "answer", 1),
      entry("u2", "a1", "user", "old follow-up", 2),
      entry("a2", "u2", "assistant", "old branch end", 3),
      fork("u2b", "a1", "edited follow-up", 10),
      entry("a2b", "u2b", "assistant", "new branch end", 11),
    ], "a2b");
    // Fork below a1: children are u2 (t2) and u2b (t10) -> follow u2b.
    expect(branchLeafId(session, "u1")).toBe("a2b");
    expect(branchLeafId(session, "a1")).toBe("a2b");
    // Each sibling branch's own walk stays on its own subtree.
    expect(branchLeafId(session, "u2")).toBe("a2");
    expect(branchLeafId(session, "u2b")).toBe("a2b");
  });

  it("returns null for an unknown anchor", () => {
    const session = makeSession([entry("u1", null, "user", "q")], "u1");
    expect(branchLeafId(session, "missing")).toBeNull();
  });
});

describe("sessionConfig", () => {
  it("returns the latest session_config entry on the active branch", () => {
    expect(sessionConfig(makeSession([configEntry("c1", null, { systemPrompt: "旧提示词", thinkingLevel: "max" }), configEntry("c2", "c1", { systemPrompt: "翻译为古文" })], "c2")))
      .toEqual({ systemPrompt: "翻译为古文" });
  });
  it("ignores config entries on branches the active leaf is not on", () => {
    // Fork: c1 -> alt (forked away) vs c1 -> main (active). The active branch
    // carries no session_config, so the forked-away config must not leak in.
    expect(sessionConfig(makeSession([
      configEntry("c1", null, { systemPrompt: "主线", thinkingLevel: "low" }),
      configEntry("alt", "c1", { systemPrompt: "分支", thinkingLevel: "high" }),
      entry("m", "c1", "user", "hello"),
    ], "m"))).toEqual({ systemPrompt: "主线" });
  });
  it("falls back per field: empty systemPrompt -> \"\"", () => {
    expect(sessionConfig(makeSession([
      configEntry("c1", null, { systemPrompt: "", thinkingLevel: "xhigh" }),
      configEntry("c2", "c1", { systemPrompt: "keep" }),
    ], "c2"))).toEqual({ systemPrompt: "keep" });
    expect(sessionConfig(makeSession([configEntry("c1", null, {})], "c1"))).toEqual({ systemPrompt: "" });
  });
  it("returns null when the session has no session_config entry", () => {
    expect(sessionConfig(makeSession([entry("a", null, "user", "hi")], "a"))).toBeNull();
  });
  it("keeps a session_config that predates a compaction visible", () => {
    const session = makeSession([
      configEntry("c1", null, { systemPrompt: "keep me" }),
      entry("b", "c1", "user", "two"),
      { type: "compaction", id: "cmp", parentId: "b", timestamp, summary: "sum", firstKeptEntryId: "b" },
      entry("d", "cmp", "user", "three"),
    ], "d");
    expect(sessionConfig(session)).toEqual({ systemPrompt: "keep me" });
  });
});

describe("sessionSummary", () => {
  it("passes through systemPrompt when present", () => {
    expect(sessionSummary({ id: "s", title: "t", createdAt: timestamp, updatedAt: timestamp, systemPrompt: "p", thinkingLevel: "max" }))
      .toEqual({ id: "s", title: "t", createdAt: timestamp, updatedAt: timestamp, systemPrompt: "p" });
  });
  it("omits null or non-string config fields", () => {
    expect(sessionSummary({ id: "s", title: "t", createdAt: timestamp, updatedAt: timestamp, systemPrompt: null, thinkingLevel: 3 }))
      .toEqual({ id: "s", title: "t", createdAt: timestamp, updatedAt: timestamp });
  });
});

describe("visibleMessageEntries", () => {
  it("stays in lockstep with visibleMessages for tool rounds and consecutive assistant entries", () => {
    const session = makeSession([
      entry("u1", null, "user", "first question"),
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp,
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: "c1", name: "search_in_book", arguments: { queries: ["x"] } }],
          timestamp: 1,
        },
      },
      {
        type: "message",
        id: "r1",
        parentId: "a1",
        timestamp,
        message: {
          role: "toolResult",
          toolCallId: "c1",
          toolName: "search_in_book",
          content: [{ type: "text", text: "[]" }],
          isError: false,
          timestamp: 2,
        },
      },
      entry("a2", "r1", "assistant", "looked up"),
      entry("u2", "a2", "user", "second question"),
      entry("a3", "u2", "assistant", "second answer"),
    ], "a3");
    const anchors = visibleMessageEntries(session);
    const visible = visibleMessages(session);
    // One anchor per UI bubble: the tool round merges into a single assistant
    // bubble anchored at the run's first assistant entry (a1).
    expect(anchors.map((anchor) => anchor.id)).toEqual(["u1", "a1", "u2", "a3"]);
    expect(anchors).toHaveLength(visible.length);
    expect(anchors.map((anchor) => (anchor.message as { role: string }).role)).toEqual(visible.map((message) => message.role));
  });
  it("stays index-aligned when a compaction entry has no summary", () => {
    const session = makeSession([
      entry("u1", null, "user", "q"),
      { type: "compaction", id: "c", parentId: "u1", timestamp, firstKeptEntryId: "u1" },
      entry("u2", "c", "user", "q2"),
    ], "u2");
    const anchors = visibleMessageEntries(session);
    const visible = visibleMessages(session);
    expect(anchors.map((anchor) => anchor.id)).toEqual(["u1", "u2"]);
    expect(anchors).toHaveLength(visible.length);
  });
  it("returns an empty anchor list for a rewound-to-root session", () => {
    const session = makeSession([entry("u1", null, "user", "q"), entry("a1", "u1", "assistant", "a")], "a1");
    expect(activeBranch({ ...session, leafId: null })).toEqual([]);
    expect(visibleMessageEntries({ ...session, leafId: null })).toEqual([]);
    expect(visibleMessages({ ...session, leafId: null })).toEqual([]);
  });
});

describe("Pi session decoder", () => {
  it("follows the active branch and excludes alternate history", () => {
    const session = decodePiSession({ header: { type: "session", version: 3, id: "s", timestamp, cwd: "" }, entries: [entry("a", null, "user", "old"), entry("b", "a", "assistant", "old answer"), entry("c", null, "user", "edited")], leafId: "c" });
    expect(activeBranch(session).map((item) => item.id)).toEqual(["c"]);
    expect(visibleMessages(session)).toEqual([{ role: "user", content: "edited" }]);
  });
  it("uses the latest compaction boundary for the model context but keeps the full branch for display", () => {
    const session = makeSession([entry("a", null, "user", "one"), entry("b", "a", "assistant", "two"), { type: "compaction", id: "c", parentId: "b", timestamp, summary: "sum", firstKeptEntryId: "b" }, entry("d", "c", "user", "three")], "d");
    expect(activeBranch(session).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    expect(contextBranch(session).map((item) => item.id)).toEqual(["c", "b", "d"]);
    const context = piContextMessages(session);
    expect((context[0] as unknown as { role: string }).role).toBe("compactionSummary");
    expect(convertPiContextToLlm(context)[0]).toMatchObject({ role: "user", content: [{ text: expect.stringContaining("sum") }] });
  });
  it("keeps full history visible around a compaction and anchors a notice at its position", () => {
    const session = makeSession([entry("a", null, "user", "one"), entry("b", "a", "assistant", "two"), { type: "compaction", id: "c", parentId: "b", timestamp, summary: "sum", firstKeptEntryId: "a" }, entry("d", "c", "user", "three")], "d");
    const visible = visibleMessages(session);
    expect(visible.map((message) => message.role)).toEqual(["user", "assistant", "notice", "user"]);
    expect(visible[2]).toEqual({ role: "notice", summary: "sum", tokensBefore: 0 });
    expect(visibleMessageEntries(session).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("copies toolResult isError onto the visible tool call", () => {
    const session = makeSession([
      {
        type: "message",
        id: "a",
        parentId: null,
        timestamp,
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: "c1", name: "search_in_book", arguments: { queries: ["x"] } }],
          timestamp: 1,
        },
      },
      {
        type: "message",
        id: "b",
        parentId: "a",
        timestamp,
        message: {
          role: "toolResult",
          toolCallId: "c1",
          toolName: "search_in_book",
          content: [{ type: "text", text: "[]" }],
          isError: true,
          timestamp: 2,
        },
      },
    ], "b");
    expect(visibleMessages(session)[0].blocks?.[0]).toMatchObject({
      type: "toolCall",
      toolCall: {
        toolCallId: "c1",
        result: "[]",
        isError: true,
      },
    });
  });
  it("rebuilds ordered blocks including thinking and merges consecutive assistant entries", () => {
    const session = makeSession([
      entry("u", null, "user", "question"),
      {
        type: "message",
        id: "a1",
        parentId: "u",
        timestamp,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "先想" },
            { type: "text", text: "我查一下" },
            { type: "toolCall", id: "c1", name: "search_in_book", arguments: { queries: ["x"] } },
          ],
          timestamp: 1,
        },
      },
      {
        type: "message",
        id: "r1",
        parentId: "a1",
        timestamp,
        message: {
          role: "toolResult",
          toolCallId: "c1",
          toolName: "search_in_book",
          content: [{ type: "text", text: "[]" }],
          isError: false,
          timestamp: 2,
        },
      },
      {
        type: "message",
        id: "a2",
        parentId: "r1",
        timestamp,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "再看" },
            { type: "text", text: "结论" },
          ],
          timestamp: 3,
        },
      },
    ], "a2");
    expect(visibleMessages(session)).toEqual([
      { role: "user", content: "question" },
      {
        role: "assistant",
        content: "我查一下结论",
        blocks: [
          { type: "thinking", text: "先想" },
          { type: "text", text: "我查一下" },
          {
            type: "toolCall",
            toolCall: {
              toolCallId: "c1",
              tool: "search_in_book",
              params: { queries: ["x"] },
              result: "[]",
              done: true,
            },
          },
          { type: "thinking", text: "再看" },
          { type: "text", text: "结论" },
        ],
      },
    ]);
  });
  it("does not merge assistant entries across a user message", () => {
    const session = makeSession([
      entry("a1", null, "assistant", "first"),
      entry("u", "a1", "user", "again"),
      entry("a2", "u", "assistant", "second"),
    ], "a2");
    expect(visibleMessages(session).map((message) => message.content)).toEqual(["first", "again", "second"]);
  });
  it("projects prompt context (selection / chapterHref) from the entry payload", () => {
    const session = makeSession([
      { type: "message", id: "u1", parentId: null, timestamp, selection: "a quoted passage", chapterHref: "OPS/ch1.xhtml", message: { role: "user", content: "what does this mean?", timestamp: 1 } },
      entry("a1", "u1", "assistant", "answer"),
    ], "a1");
    expect(visibleMessages(session)[0]).toMatchObject({
      role: "user",
      content: "what does this mean?",
      selection: "a quoted passage",
      chapterHref: "OPS/ch1.xhtml",
    });
  });
  it("degrades gracefully for legacy user entries without context fields", () => {
    const session = makeSession([entry("u1", null, "user", "plain question")], "u1");
    expect(visibleMessages(session)).toEqual([{ role: "user", content: "plain question" }]);
  });
  it("carries stopReason only for non-normal assistant terminal states", () => {
    const session = makeSession([
      entry("u1", null, "user", "q"),
      { type: "message", id: "a1", parentId: "u1", timestamp, message: { role: "assistant", content: [{ type: "text", text: "stopped midway" }], stopReason: "aborted", timestamp: 2 } },
      { type: "message", id: "u2", parentId: "a1", timestamp, message: { role: "user", content: "again", timestamp: 3 } },
      { type: "message", id: "a2", parentId: "u2", timestamp, message: { role: "assistant", content: [{ type: "text", text: "full answer" }], stopReason: "stop", timestamp: 4 } },
    ], "a2");
    const visible = visibleMessages(session);
    expect(visible[1]).toMatchObject({ role: "assistant", content: "stopped midway", stopReason: "aborted" });
    expect(visible[3].stopReason).toBeUndefined();
  });
  it("takes the merged assistant bubble's stopReason from the run's last entry", () => {
    const session = makeSession([
      entry("u1", null, "user", "q"),
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp,
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: "c1", name: "search_in_book", arguments: { queries: ["x"] } }],
          stopReason: "toolUse",
          timestamp: 1,
        },
      },
      {
        type: "message",
        id: "r1",
        parentId: "a1",
        timestamp,
        message: {
          role: "toolResult",
          toolCallId: "c1",
          toolName: "search_in_book",
          content: [{ type: "text", text: "[]" }],
          isError: false,
          timestamp: 2,
        },
      },
      {
        type: "message",
        id: "a2",
        parentId: "r1",
        timestamp,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "partial answer" }],
          stopReason: "aborted",
          timestamp: 3,
        },
      },
    ], "a2");
    // a1 (toolUse, a normal intermediate stop) + a2 (aborted) merge into one
    // bubble; the terminal state is the run's last entry.
    expect(visibleMessages(session)[1]).toMatchObject({ role: "assistant", content: "partial answer", stopReason: "aborted" });
  });
  it("normalizes legacy null content and rejects malformed known messages", () => {
    const normalized = makeSession([{ type: "message", id: "a", parentId: null, timestamp, message: { role: "assistant", content: null } }], "a");
    expect((normalized.entries[0].message as { content: unknown }).content).toEqual([]);
    expect(() => makeSession([{ type: "message", id: "a", parentId: null, timestamp, message: { role: "toolResult", content: [], toolCallId: "call" } }], "a")).toThrow("Invalid Pi tool result");
  });
});

describe("contextBranch pruning", () => {
  const call = (id: string, parentId: string, callId: string, name: string, args: Record<string, unknown>) => ({ type: "message", id, parentId, timestamp, message: { role: "assistant", content: [{ type: "toolCall", id: callId, name, arguments: args }], timestamp: 1 } });
  const result = (id: string, parentId: string, callId: string, name: string, text: string) => ({ type: "message", id, parentId, timestamp, message: { role: "toolResult", toolCallId: callId, toolName: name, content: [{ type: "text", text }], isError: false, timestamp: 1 } });
  const prune = (id: string, parentId: string, throughEntryId: string) => ({ type: "context_prune", id, parentId, timestamp, throughEntryId });
  const resultText = (item: PiSessionEntry) => ((item.message as { content: Array<{ text: string }> }).content[0].text);
  const base = [
    entry("u1", null, "user", "explain chapter 3"),
    call("c1", "u1", "call1", "read_chapter", { chapterIndex: 3, part: 1 }),
    result("r1", "c1", "call1", "read_chapter", "long chapter text"),
    call("c2", "r1", "call2", "draw_mindmap", { title: "t" }),
    result("r2", "c2", "call2", "draw_mindmap", "{\"ok\":true}"),
    entry("a1", "r2", "assistant", "answer"),
    entry("u2", "a1", "user", "and chapter 4?"),
    call("c3", "u2", "call3", "read_chapter", { chapterIndex: 4 }),
    result("r3", "c3", "call3", "read_chapter", "chapter four"),
  ];

  it("replaces Book tool results up to the prune with re-read placeholders, keeping the call pairing", () => {
    const session = makeSession([...base, prune("p1", "r3", "a1")], "p1");
    const projected = contextBranch(session);
    const r1 = projected.find((item) => item.id === "r1")!;
    expect(r1.pruned).toBe(true);
    expect(r1.message).toMatchObject({ role: "toolResult", toolCallId: "call1", toolName: "read_chapter", isError: false });
    expect(resultText(r1)).toBe("[Result of read_chapter(chapterIndex=3, part=1) was cleared to save context. Call read_chapter again if you need it.]");
    // Non-Book tools and results after the prune point stay intact.
    expect(resultText(projected.find((item) => item.id === "r2")!)).toBe("{\"ok\":true}");
    expect(resultText(projected.find((item) => item.id === "r3")!)).toBe("chapter four");
  });

  it("applies only the latest prune and leaves the display branch untouched", () => {
    const session = makeSession([...base, prune("p1", "r3", "u1"), prune("p2", "p1", "r3")], "p2");
    const projected = contextBranch(session);
    expect(projected.filter((item) => item.pruned).map((item) => item.id)).toEqual(["r1", "r3"]);
    expect(resultText(activeBranch(session).find((item) => item.id === "r1")!)).toBe("long chapter text");
    expect(visibleMessages(session).map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("combines with a later compaction", () => {
    const compaction = { type: "compaction", id: "cmp", parentId: "p1", timestamp, summary: "sum", firstKeptEntryId: "u2", tokensBefore: 1 };
    const session = makeSession([...base, prune("p1", "r3", "r3"), compaction], "cmp");
    const projected = contextBranch(session);
    expect(projected.map((item) => item.id)).toEqual(["cmp", "u2", "c3", "r3", "p1"]);
    expect(projected.find((item) => item.id === "r3")!.pruned).toBe(true);
  });

  it("does not apply a prune from another branch", () => {
    const session = makeSession([...base, prune("p1", "r3", "r3"), entry("u2b", "a1", "user", "edited")], "u2b");
    expect(contextBranch(session).some((item) => item.pruned)).toBe(false);
  });

  it("sends placeholders to the model", () => {
    const session = makeSession([...base, prune("p1", "r3", "r3")], "p1");
    const toolResults = convertPiContextToLlm(piContextMessages(session)).filter((message) => message.role === "toolResult");
    expect(toolResults.map((message) => (message.content[0] as { text: string }).text)).toEqual([
      expect.stringContaining("read_chapter(chapterIndex=3, part=1)"),
      "{\"ok\":true}",
      expect.stringContaining("read_chapter(chapterIndex=4)"),
    ]);
  });
});

describe("guided sessions", () => {
  const step = (id: string, parentId: string | null, part: number) => ({
    ...entry(id, parentId, "user", `step ${part}`),
    guide: { chapterIndex: 4, part, totalParts: 3, chapterTitle: "Chapter 5" },
  });

  it("keeps the guided kind from the header and drops unknown kinds", () => {
    const guided = decodePiSession({ header: { type: "session", version: 3, id: "g", timestamp, cwd: "", kind: "guided" }, entries: [], leafId: null });
    expect(guided.header.kind).toBe("guided");
    const other = decodePiSession({ header: { type: "session", version: 3, id: "o", timestamp, cwd: "", kind: "tutor" }, entries: [], leafId: null });
    expect(other.header.kind).toBeUndefined();
  });

  it("decodes only well-formed guided steps", () => {
    expect(decodeGuide({ chapterIndex: 1, part: 0, totalParts: 1 })).toEqual({ chapterIndex: 1, part: 0, totalParts: 1 });
    expect(decodeGuide({ chapterIndex: 1, part: 1, totalParts: 1 })).toBeNull();
    expect(decodeGuide({ chapterIndex: -1, part: 0, totalParts: 1 })).toBeNull();
    expect(decodeGuide("chapter 1")).toBeNull();
    expect(decodeGuide({ chapterIndex: 1, part: 0, totalParts: 2, skim: true })).toMatchObject({ skim: true });
    expect(decodeGuide({ chapterIndex: 1, part: 0, totalParts: 2, skim: "yes" })).not.toHaveProperty("skim");
  });

  it("decodes a guided step's block range and label part, rejecting a malformed one", () => {
    const from = { chapterIndex: 1, chapterTitle: "One", block: 4, snippet: "It was", paragraph: 3 };
    const to = { chapterIndex: 3, block: 0 };
    expect(decodeGuide({ from, to, skim: true, part: { index: 1, total: 2 } })).toEqual({ from, to, part: { index: 1, total: 2 } });
    expect(decodeGuide({ from, to, part: { index: 2, total: 2 } })).toEqual({ from, to });
    expect(decodeGuide({ from: { chapterIndex: 1, block: 4, snippet: 7, paragraph: 0.5 }, to: { chapterIndex: 1, block: 5 } }))
      .toEqual({ from: { chapterIndex: 1, block: 4 }, to: { chapterIndex: 1, block: 5 } });
    expect(decodeGuide({ from: { chapterIndex: 1, block: -1 }, to: { chapterIndex: 1, block: 5 } })).toBeNull();
    expect(decodeGuide({ from: { chapterIndex: 1, block: 4 } })).toBeNull();
  });

  it("reads a range recorded with its ends under `range` as a block range", () => {
    const range = { from: { chapterIndex: 1, block: 4 }, to: { chapterIndex: 3, block: 0 } };
    expect(decodeGuide({ chapterIndex: 1, part: 1, totalParts: 2, range, skim: true })).toEqual(range);
    expect(decodeGuide({ chapterIndex: 1, part: 1, totalParts: 2, range: { from: range.from } })).toBeNull();
  });

  it("puts the guide on visible user messages", () => {
    const session = makeSession([step("u1", null, 0), entry("a1", "u1", "assistant", "retelling")], "a1");
    expect(visibleMessages(session)[0]).toMatchObject({ role: "user", guide: { chapterIndex: 4, part: 0 } });
  });

  it("lists the steps on the active branch, skipping side questions", () => {
    const entries = [
      step("u1", null, 0), entry("a1", "u1", "assistant", "part one"),
      step("u2", "a1", 1), entry("a2", "u2", "assistant", "part two"),
      entry("q1", "a2", "user", "side question"), entry("a3", "q1", "assistant", "answer"),
    ];
    expect(guidedTurns(makeSession(entries, "a3")).map((turn) => turn.step)).toEqual([expect.objectContaining({ part: 0 }), expect.objectContaining({ part: 1 })]);
    expect(guidedTurns(makeSession(entries, "a1")).map((turn) => turn.step)).toEqual([expect.objectContaining({ part: 0 })]);
    expect(guidedTurns(makeSession([entry("q", null, "user", "hi")], "q"))).toEqual([]);
  });

  // A step the assistant took: its guide_step call and the tool result carrying the step.
  const taken = (id: string, parentId: string | null, part: number) => [
    { type: "message", id: `${id}c`, parentId, timestamp, message: { role: "assistant", content: [{ type: "text", text: "Next up. " }, { type: "toolCall", id: `call-${id}`, name: "guide_step", arguments: {} }], timestamp: 1 } },
    { type: "message", id, parentId: `${id}c`, timestamp, guide: { chapterIndex: 4, part, totalParts: 2 }, message: { role: "toolResult", toolCallId: `call-${id}`, toolName: "guide_step", content: [{ type: "text", text: "Guided step" }], isError: false, timestamp: 1 } },
  ];

  it("reads steps the assistant took from their tool results, next to steps sent as user messages", () => {
    const entries = [
      step("u1", null, 0), entry("a1", "u1", "assistant", "part one"),
      entry("q1", "a1", "user", "继续带读"), ...taken("t1", "q1", 1), entry("a2", "t1", "assistant", "part two"),
      entry("q2", "a2", "user", "side question"), entry("a3", "q2", "assistant", "answer"),
    ];
    const session = makeSession(entries, "a3");
    expect(guidedTurns(session)).toEqual([
      { step: expect.objectContaining({ part: 0 }), text: "part one" },
      { step: expect.objectContaining({ part: 1 }), text: "part two" },
    ]);
    const call = visibleMessages(session).flatMap((message) => message.role === "assistant" ? message.blocks ?? [] : []).find((block) => block.type === "toolCall");
    expect(call).toMatchObject({ toolCall: { tool: "guide_step", guide: { chapterIndex: 4, part: 1 } } });
  });

  it("puts a guide request on its user message, without a malformed step", () => {
    const request = (id: string, guideRequest: unknown) => ({ ...entry(id, null, "user", "继续带读"), guideRequest });
    expect(visibleMessages(makeSession([request("u1", {})], "u1"))[0]).toEqual({ role: "user", content: "继续带读", guideRequest: {} });
    expect(visibleMessages(makeSession([request("u1", { step: { chapterIndex: 4, part: 0, totalParts: 2 } })], "u1"))[0]).toMatchObject({ guideRequest: { step: { chapterIndex: 4 } } });
    expect(visibleMessages(makeSession([request("u1", { step: { chapterIndex: -1 } })], "u1"))[0]).toMatchObject({ guideRequest: {} });
    expect(visibleMessages(makeSession([request("u1", "continue")], "u1"))[0]).not.toHaveProperty("guideRequest");
    // A request is not a step.
    expect(guidedTurns(makeSession([request("u1", { step: { chapterIndex: 4, part: 0, totalParts: 2 } })], "u1"))).toEqual([]);
  });

  const recap = (id: string, parentId: string, chapterIndex: number, text: string) => ({
    type: "custom_message", id, parentId, timestamp, customType: "guideRecap", display: true,
    content: `Chapter recap (chapterIndex ${chapterIndex}):\n\n${text}`,
    details: { chapterIndex, chapterTitle: `Chapter ${chapterIndex + 1}`, text },
  });

  it("pairs each guided step on the branch with its retelling, leaving out side questions", () => {
    const entries = [
      step("u1", null, 0), entry("a1", "u1", "assistant", "part one"),
      entry("q1", "a1", "user", "side question"), entry("a2", "q1", "assistant", "answer"),
      step("u2", "a2", 1), entry("a3", "u2", "assistant", "part two, "), entry("a4", "a3", "assistant", "continued"),
    ];
    expect(guidedTurns(makeSession(entries, "a4"))).toEqual([
      { step: expect.objectContaining({ part: 0 }), text: "part one" },
      { step: expect.objectContaining({ part: 1 }), text: "part two, continued" },
    ]);
  });

  it("keeps chapter recaps silent in visibleMessages while exposing them via guideRecapChapters and contextBranch", () => {
    const session = makeSession([step("u1", null, 2), entry("a1", "u1", "assistant", "retelling"), recap("r1", "a1", 4, "The gist.")], "r1");
    expect(visibleMessages(session)).toHaveLength(2);
    expect(visibleMessageEntries(session).map((item) => item.id)).toEqual(["u1", "a1"]);
    expect(guideRecapChapters(session)).toEqual([{ chapterIndex: 4, chapterTitle: "Chapter 5" }]);
    expect(guideRecapChapters(makeSession([step("u1", null, 2), entry("a1", "u1", "assistant", "retelling")], "a1"))).toEqual([]);
  });

  it("decodes a recap of several chapters, dropping a malformed range end", () => {
    const grouped = { ...recap("r1", "a1", 4, "The gist."), details: { chapterIndex: 4, chapterTitle: "Chapter 5", throughChapterIndex: 6, throughChapterTitle: "Chapter 7", text: "The gist." } };
    const session = makeSession([step("u1", null, 2), entry("a1", "u1", "assistant", "retelling"), grouped], "r1");
    expect(visibleMessages(session)).toHaveLength(2);
    expect(guideRecapChapters(session)).toEqual([{ chapterIndex: 4, chapterTitle: "Chapter 5", throughChapterIndex: 6, throughChapterTitle: "Chapter 7" }]);
    const malformed = { ...grouped, details: { chapterIndex: 4, throughChapterIndex: 3, text: "The gist." } };
    expect(guideRecapChapters(makeSession([step("u1", null, 2), entry("a1", "u1", "assistant", "retelling"), malformed], "r1"))).toEqual([{ chapterIndex: 4 }]);
  });

  it("keeps recaps that a compaction cut off in the model context, right after the summary", () => {
    const session = makeSession([
      step("u1", null, 2), entry("a1", "u1", "assistant", "retelling"), recap("r1", "a1", 4, "The gist."),
      entry("q1", "r1", "user", "side question"), entry("a2", "q1", "assistant", "answer"),
      { type: "compaction", id: "c1", parentId: "a2", timestamp, summary: "summary", firstKeptEntryId: "q1", tokensBefore: 10 },
    ], "c1");
    expect(contextBranch(session).map((item) => item.id)).toEqual(["c1", "r1", "q1", "a2"]);
  });

  it("passes kind and guide through the summary", () => {
    expect(sessionSummary({ id: "g", title: "t", createdAt: timestamp, updatedAt: timestamp, kind: "guided", guide: { chapterIndex: 2, part: 0, totalParts: 1 } }))
      .toMatchObject({ kind: "guided", guide: { chapterIndex: 2, part: 0, totalParts: 1 } });
    const ordinary = sessionSummary({ id: "o", title: "t", createdAt: timestamp, updatedAt: timestamp, kind: null, guide: null });
    expect(ordinary.kind).toBeUndefined();
    expect(ordinary.guide).toBeUndefined();
  });
});

describe("chapter side-threads in Pi sessions", () => {
  const timestamp = "2026-04-01T00:00:00Z";
  const stepGuide = (chapterIndex: number, fromBlock: number, toBlock: number, title: string) => ({
    from: { chapterIndex, chapterTitle: title, block: fromBlock },
    to: { chapterIndex, chapterTitle: title, block: toBlock },
  });
  const toolTurn = (
    userId: string,
    parentId: string | null,
    assistant1Id: string,
    toolResultId: string,
    assistant2Id: string,
    callId: string,
    chapterIndex: number,
    fromBlock: number,
    toBlock: number,
    title: string,
    explanation: string,
  ): PiSessionEntry[] => [
    {
      type: "message",
      id: userId,
      parentId,
      timestamp,
      guideRequest: {},
      message: { role: "user", content: "继续带读", timestamp: 1 },
    },
    {
      type: "message",
      id: assistant1Id,
      parentId: userId,
      timestamp,
      message: {
        role: "assistant",
        content: [{ type: "toolCall", id: callId, name: "guide_step", arguments: {} }],
        timestamp: 2,
      },
    },
    {
      type: "message",
      id: toolResultId,
      parentId: assistant1Id,
      timestamp,
      guide: stepGuide(chapterIndex, fromBlock, toBlock, title),
      message: {
        role: "toolResult",
        toolCallId: callId,
        toolName: "guide_step",
        isError: false,
        content: [{ type: "text", text: `Source text for ${title} ${fromBlock}-${toBlock}` }],
        timestamp: 3,
      },
    },
    {
      type: "message",
      id: assistant2Id,
      parentId: toolResultId,
      timestamp,
      message: {
        role: "assistant",
        content: [{ type: "text", text: explanation }],
        timestamp: 4,
      },
    },
  ];

  const sideMsg = (
    id: string,
    parentId: string | null,
    anchorId: string | null,
    role: "user" | "assistant",
    text: string,
    ts = timestamp,
  ): PiSessionEntry => ({
    type: "message",
    id,
    parentId,
    timestamp: ts,
    sideThread: { anchorId },
    message:
      role === "user"
        ? { role: "user", content: text, timestamp: 10 }
        : { role: "assistant", content: [{ type: "text", text }], timestamp: 11 },
  });

  it("isolates chapter side-threads from spine branches and projects chapter-accurate context even after later window cuts", () => {
    const entries: PiSessionEntry[] = [
      {
        type: "custom_message",
        id: "snap1",
        parentId: null,
        timestamp,
        customType: "bookSnapshot",
        content: "Book snapshot",
        display: false,
      },
      ...toolTurn("u3a", "snap1", "a3a1", "tr3a", "a3a2", "c3a", 2, 0, 4, "Chapter 3", "Ch3 part 1"),
      ...toolTurn("u3b", "a3a2", "a3b1", "tr3b", "a3b2", "c3b", 2, 5, 9, "Chapter 3", "Ch3 part 2"),
      {
        type: "custom_message",
        id: "recap3",
        parentId: "a3b2",
        timestamp,
        customType: "guideRecap",
        content: "Recap Ch3",
        display: false,
        details: { chapterIndex: 2, chapterTitle: "Chapter 3", text: "Summary of Ch3" },
      },
      {
        type: "guide_window_cut",
        id: "cut4",
        parentId: "recap3",
        timestamp,
        firstKeptEntryId: null,
        reason: "batch",
      },
      ...toolTurn("u4a", "cut4", "a4a1", "tr4a", "a4a2", "c4a", 3, 0, 5, "Chapter 4", "Ch4 part 1"),
      // Follow-up anchored on Chapter 3's run anchor (`u3a`):
      sideMsg("q3_1", "u3a", "u3a", "user", "Explain Ch3 part 1"),
      sideMsg("ans3_1", "q3_1", "u3a", "assistant", "Here is Ch3 part 1 clarified."),
      sideMsg("q3_2", "ans3_1", "u3a", "user", "And how does Ch3 part 2 connect?"),
    ];

    const session = makeSession(entries, "a4a2");
    session.header.kind = "guided";

    // Side-thread entries are tagged and completely excluded from spine branch navigation.
    expect(isSideThreadEntry(entries[entries.length - 1])).toBe(true);
    expect(branchNavigation(session).size).toBe(0);
    expect(branchLeafId(session, "u3a")).toBe("a4a2");

    // Spine runs resolve both Ch3 (two steps merged) and Ch4.
    const runs = guideSpineRuns(session);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ anchorEntryId: "u3a", endEntryId: "a3b2", chapterIndex: 2 });
    expect(runs[1]).toMatchObject({ anchorEntryId: "u4a", endEntryId: "a4a2", chapterIndex: 3 });
    expect(resolveGuideRunForAnchor(session, "u3a")?.endEntryId).toBe("a3b2");

    // Ch3 side-thread context sees Ch3 part 1 + part 2 (unaffected by later cut4 / Ch4) + Ch3 Q&As.
    const ch3Ctx = sideThreadContextEntries(session, "u3a", "a3b2").map((e) => e.id);
    expect(ch3Ctx).toEqual([
      "snap1",
      "u3a", "a3a1", "tr3a", "a3a2",
      "u3b", "a3b1", "tr3b", "a3b2",
      "q3_1", "ans3_1", "q3_2",
    ]);
    expect(ch3Ctx).not.toContain("u4a");
    expect(ch3Ctx).not.toContain("recap3");
    expect(piSideThreadContextMessages(session, "u3a", "a3b2")).toHaveLength(ch3Ctx.length);

    // Spine context for Ch4 stays pure (no Ch3 follow-ups).
    const spineCtx = contextBranch(session).map((e) => e.id);
    expect(spineCtx).not.toContain("q3_1");
    expect(spineCtx).toContain("recap3");
    expect(spineCtx).toContain("a4a2");

    // Snapshot projects visible side-thread messages cleanly.
    const snaps = sideThreadSnapshots(session);
    expect(Object.keys(snaps)).toEqual(["u3a"]);
    expect(snaps.u3a.messages.map((m) => (m.role === "user" || m.role === "assistant" ? m.content : ""))).toEqual([
      "Explain Ch3 part 1",
      "Here is Ch3 part 1 clarified.",
      "And how does Ch3 part 2 connect?",
    ]);
  });

  it("supports independent edit/regenerate branching inside a chapter side-thread and root pre-guide side-threads", () => {
    const entries: PiSessionEntry[] = [
      sideMsg("pre1", null, null, "user", "About this book", "2026-04-01T00:00:01Z"),
      sideMsg("pre_a1", "pre1", null, "assistant", "Overview", "2026-04-01T00:00:02Z"),
      ...toolTurn("u1", null, "a1", "tr1", "a2", "c1", 0, 0, 2, "Chapter 1", "Ch1 explanation"),
      sideMsg("q1", "u1", "u1", "user", "First phrasing", "2026-04-01T00:01:00Z"),
      sideMsg("ans1", "q1", "u1", "assistant", "First reply", "2026-04-01T00:01:01Z"),
      // Edited q1 inside Ch1's side-thread (forks at u1):
      sideMsg("q1_edit", "u1", "u1", "user", "Edited phrasing", "2026-04-01T00:02:00Z"),
      sideMsg("ans1_edit", "q1_edit", "u1", "assistant", "Edited reply", "2026-04-01T00:02:01Z"),
    ];
    const session = makeSession(entries, "a2");
    session.header.kind = "guided";

    // Spine branch navigation stays clean; side-thread navigation tracks the edit fork.
    expect(branchNavigation(session).size).toBe(0);
    const snaps = sideThreadSnapshots(session);
    expect(snaps[ROOT_SIDE_THREAD_KEY].messages).toHaveLength(2);
    expect(snaps.u1.messages.map((m) => (m.role === "user" || m.role === "assistant" ? m.content : ""))).toEqual([
      "Edited phrasing",
      "Edited reply",
    ]);
    expect(snaps.u1.navigation.q1_edit?.options.map((o) => o.anchorId)).toEqual(["q1", "q1_edit"]);
    expect(snaps.u1.navigation.q1_edit?.activeIndex).toBe(1);

    // Switching back to the original phrasing via preferredLeaves resolves its leaf cleanly.
    const origLeaf = sideThreadBranchLeafId(session, "u1", "q1");
    expect(origLeaf).toBe("ans1");
    const switched = sideThreadSnapshots(session, new Map([["u1", origLeaf!]]));
    expect(switched.u1.messages[0]).toMatchObject({ role: "user", content: "First phrasing" });
    expect(switched.u1.navigation.q1?.activeIndex).toBe(0);
  });

  it("isolates off-spine step revisions from spine branches and projects spoiler-free context", () => {
    const revMsg = (
      id: string,
      parentId: string,
      targetAnchorId: string,
      revisionId: string,
      text: string,
      opts?: { pace?: "standard" | "compact" | "deep"; styleOverride?: string; modelId?: string; stopReason?: "error" | "aborted" },
      tsValue = "2026-04-01T00:05:00Z",
    ): PiSessionEntry => ({
      type: "message",
      id,
      parentId,
      timestamp: tsValue,
      stepRevision: {
        targetAnchorId,
        revisionId,
        ...(opts?.pace ? { pace: opts.pace } : {}),
        ...(opts?.styleOverride ? { styleOverride: opts.styleOverride } : {}),
        ...(opts?.modelId ? { modelId: opts.modelId } : {}),
      },
      message: {
        role: "assistant",
        content: text ? [{ type: "text", text }] : [],
        ...(opts?.stopReason ? { stopReason: opts.stopReason } : {}),
        timestamp: Date.parse(tsValue),
      },
    });

    const entries: PiSessionEntry[] = [
      { type: "custom_message", id: "snap1", parentId: null, timestamp: "2026-04-01T00:00:00Z", customType: "bookSnapshot", content: "Book TOC", display: false },
      ...toolTurn("u2", "snap1", "a2_1", "tr2", "a2_2", "c2", 1, 0, 3, "Chapter 2", "Ch2 original explanation"),
      { type: "custom_message", id: "recap2", parentId: "a2_2", timestamp: "2026-04-01T00:01:00Z", customType: "guideRecap", content: "Ch2 recap", display: false, details: { chapterIndex: 1, chapterTitle: "Chapter 2", text: "Recap 2" } },
      ...toolTurn("u3", "recap2", "a3_1", "tr3", "a3_2", "c3", 2, 0, 3, "Chapter 3", "Ch3 explanation"),
      // Off-spine revisions anchored on Ch2's step assistant anchor (`a2_1`):
      revMsg("rev_fail", "a2_1", "a2_1", "rev-fail", "", { stopReason: "error" }, "2026-04-01T00:02:00Z"),
      revMsg("rev_deep", "a2_1", "a2_1", "rev-deep", "Ch2 deeper explanation", { pace: "deep", modelId: "claude-sonnet" }, "2026-04-01T00:03:00Z"),
      revMsg("rev_custom", "a2_1", "a2_1", "rev-custom", "Ch2 example-rich explanation", { styleOverride: "多举例子" }, "2026-04-01T00:04:00Z"),
      // Chapter 2 side-thread question:
      sideMsg("q2", "u2", "u2", "user", "Why did the author say this?"),
    ];

    const session = makeSession(entries, "a3_2");
    session.header.kind = "guided";

    // Decoding & off-spine classification
    expect(isStepRevisionEntry(entries[entries.length - 2])).toBe(true);
    expect(isOffSpineEntry(entries[entries.length - 2])).toBe(true);
    expect(decodeStepRevision(entries[entries.length - 2])).toMatchObject({
      targetAnchorId: "a2_1",
      revisionId: "rev-custom",
      styleOverride: "多举例子",
    });

    // Excluded from spine branch navigation and side-thread snapshots
    expect(branchNavigation(session).size).toBe(0);
    expect(branchLeafId(session, "a2_1")).toBe("a3_2");
    expect(sideThreadSnapshots(session).u2.messages).toHaveLength(1);

    // Revision snapshots suppress inactive empty failed attempts and default to newest good revision
    const snaps = stepRevisionSnapshots(session);
    expect(snaps.a2_1.revisions.map((r) => r.revisionId)).toEqual(["rev-deep", "rev-custom"]);
    expect(snaps.a2_1.activeRevisionId).toBe("rev-custom");

    // Preferred revision can select an earlier revision or the original spine explanation
    const preferOriginal = new Map([["a2_1", ORIGINAL_STEP_REVISION_ID]]);
    expect(stepRevisionSnapshots(session, preferOriginal).a2_1.activeRevisionId).toBe(ORIGINAL_STEP_REVISION_ID);

    // Spoiler-free revision context for Ch2(a2_1) includes bookSnapshot only (before u2), no old Ch2/Ch3
    expect(stepRevisionContextEntries(session, "a2_1").map((e) => e.id)).toEqual(["snap1"]);

    // Spoiler-free revision context for Ch3(a3_1) includes Ch2 with its ACTIVE revision substituted
    const ch3RevCtx = stepRevisionContextEntries(session, "a3_1");
    expect(ch3RevCtx.map((e) => e.id)).toEqual(["snap1", "u2", "a2_1", "tr2", "rev_custom", "recap2"]);

    // Chapter 2 side-thread context also reflects the active revision for Ch2
    const ch2SideCtx = sideThreadContextEntries(session, "u2", "a2_2");
    expect(ch2SideCtx.map((e) => e.id)).toEqual(["snap1", "u2", "a2_1", "tr2", "rev_custom", "q2"]);

    // guidedTurns picks up the active revision text (for Chapter recap refresh)
    expect(guidedTurns(session)[0].text).toBe("Ch2 example-rich explanation");
    expect(guidedTurns(session, preferOriginal)[0].text).toBe("Ch2 original explanation");

    // applyActiveStepRevisions leaves original intact when ORIGINAL_STEP_REVISION_ID is selected
    const spineWithOrig = applyActiveStepRevisions(activeBranch(session), session, preferOriginal);
    expect(spineWithOrig.map((e) => e.id)).toContain("a2_2");
    expect(spineWithOrig.map((e) => e.id)).not.toContain("rev_custom");
  });

  it("projects off-spine guideMemory with epoch-frozen book_memory, rollback isolation, and mid-epoch focus deltas", () => {
    const toolTurn = (
      userId: string,
      parentId: string | null,
      callId: string,
      resultId: string,
      answerId: string,
      toolCallId: string,
      chapterIndex: number,
      title: string,
      answerText: string,
    ): PiSessionEntry[] => [
      entry(userId, parentId, "user", `Guide ${title}`),
      {
        type: "message",
        id: callId,
        parentId: userId,
        timestamp,
        message: { role: "assistant", content: [{ type: "toolCall", id: toolCallId, name: "guide_step", arguments: {} }], timestamp: 1 },
      },
      {
        type: "message",
        id: resultId,
        parentId: callId,
        timestamp,
        guide: { from: { chapterIndex, chapterTitle: title, block: 0 }, to: { chapterIndex, chapterTitle: title, block: 4 } },
        message: { role: "toolResult", toolCallId, toolName: "guide_step", content: [{ type: "text", text: `source ${title}` }], isError: false, timestamp: 1 },
      },
      entry(answerId, resultId, "assistant", answerText),
    ];

    const focus1: PiSessionEntry = {
      type: "guide_memory",
      id: "focus1",
      parentId: null,
      timestamp,
      guideMemory: { kind: "reader_focus", anchorId: null },
      items: [{ id: "f1", text: "Track concept X", createdAt: timestamp }],
      dismissedInferred: [],
    };
    const mem1: PiSessionEntry = {
      type: "guide_memory",
      id: "mem1",
      parentId: "a1_2",
      timestamp,
      guideMemory: { kind: "chapter_bundle", anchorId: "a1_2", runAnchorId: "u1", chapterIndex: 0, chapterTitle: "Chapter 1" },
      digest: { thesis: "Ch1 thesis", points: ["P1"], anchors: [{ term: "X", note: "Introduced" }], quotes: [], milestone: "Ch1 introduces X." },
      ledger: {
        arcSummary: "Arc through Ch1",
        milestones: [{ chapterIndex: 0, chapterTitle: "Chapter 1", runAnchorId: "u1", summary: "Ch1 introduces X." }],
        entities: [{ name: "X", note: "First defined", chapters: "Ch.1" }],
        openThreads: [{ text: "How X evolves", chapter: "Ch.1" }],
        inferredFocus: ["Reader asked about X"],
      },
    };
    const mem2: PiSessionEntry = {
      type: "guide_memory",
      id: "mem2",
      parentId: "a2_2",
      timestamp,
      guideMemory: { kind: "chapter_bundle", anchorId: "a2_2", runAnchorId: "u2", chapterIndex: 1, chapterTitle: "Chapter 2" },
      digest: { thesis: "Ch2 thesis", points: ["P2"], anchors: [{ term: "X", note: "Refined" }], quotes: [], milestone: "Ch2 refines X." },
      ledger: {
        arcSummary: "Arc through Ch2",
        milestones: [
          { chapterIndex: 0, chapterTitle: "Chapter 1", runAnchorId: "u1", summary: "Ch1 introduces X." },
          { chapterIndex: 1, chapterTitle: "Chapter 2", runAnchorId: "u2", summary: "Ch2 refines X." },
        ],
        entities: [{ name: "X", note: "Refined in Ch2", chapters: "Ch.1→Ch.2" }],
        openThreads: [],
        inferredFocus: [],
      },
    };
    const focus2: PiSessionEntry = {
      type: "guide_memory",
      id: "focus2",
      parentId: null,
      timestamp,
      guideMemory: { kind: "reader_focus", anchorId: null },
      items: [
        { id: "f1", text: "Track concept X", createdAt: timestamp },
        { id: "f2", text: "Compare with Y", createdAt: timestamp },
      ],
      dismissedInferred: ["Reader asked about X"],
    };

    const entries: PiSessionEntry[] = [
      { type: "custom_message", id: "snap1", parentId: null, timestamp, customType: "bookSnapshot", content: "Book snapshot", display: false },
      focus1,
      ...toolTurn("u1", "snap1", "a1_1", "tr1", "a1_2", "c1", 0, "Chapter 1", "Ch1 full"),
      mem1,
      { type: "guide_window_cut", id: "cut1", parentId: "a1_2", timestamp, firstKeptEntryId: null, reason: "batch", memoryEntryId: "mem1", focusEntryId: "focus1" },
      ...toolTurn("u2", "cut1", "a2_1", "tr2", "a2_2", "c2", 1, "Chapter 2", "Ch2 full"),
      // Async mem2 lands AFTER cut1 while Ch2 is still in the active window!
      mem2,
      // User edits focus mid-epoch AFTER cut1!
      focus2,
    ];

    const session = makeSession(entries, "a2_2");
    session.header.kind = "guided";

    expect(isGuideMemoryEntry(mem1)).toBe(true);
    expect(isOffSpineEntry(mem1)).toBe(true);
    expect(isOffSpineEntry(focus1)).toBe(true);
    expect(guideRecapChapters(session).map((c) => c.chapterIndex)).toEqual([0, 1]);

    // UI snapshot immediately sees BOTH digests, latest ledger (mem2), and latest focus (focus2).
    const snap = guideMemorySnapshot(session);
    expect(Object.keys(snap.digests).sort()).toEqual(["u1", "u2"]);
    expect(snap.ledger?.entryId).toBe("mem2");
    expect(snap.pinnedFocus.map((f) => f.text)).toEqual(["Track concept X", "Compare with Y"]);

    // Model context stays FROZEN on mem1 + focus1 (Prompt Cache preserved!) while Ch2 is still in full.
    const ctx = contextBranch(session);
    const frozenEntry = ctx.find((e) => e.customType === GUIDE_BOOK_MEMORY);
    expect(frozenEntry).toBeDefined();
    expect(String(frozenEntry?.content)).toContain("Arc through Ch1");
    expect(String(frozenEntry?.content)).not.toContain("Arc through Ch2");
    expect(String(frozenEntry?.content)).toContain("Track concept X");
    expect(String(frozenEntry?.content)).not.toContain("Compare with Y");
    // Ch2 full explanation stays in window without duplicating mem2.
    expect(ctx.map((e) => e.id)).toContain("a2_2");
    expect(ctx.some((e) => e.type === GUIDE_MEMORY)).toBe(false);

    // Mid-epoch reader_focus edit is surfaced via pendingReaderFocusDelta for per-turn readingContext!
    expect(pendingReaderFocusDelta(session)?.map((f) => f.text)).toEqual(["Track concept X", "Compare with Y"]);

    // Rolling back spine leaf to Ch1 hides Ch2 digest & reverts ledger to mem1, while preserving root-anchored reader_focus!
    const rolledBack = makeSession(entries, "a1_2");
    const rolledSnap = guideMemorySnapshot(rolledBack);
    expect(Object.keys(rolledSnap.digests)).toEqual(["u1"]);
    expect(rolledSnap.ledger?.entryId).toBe("mem1");
    expect(rolledSnap.pinnedFocus).toHaveLength(2);

    // Chapter 2 side-thread inherits the exact same frozen prefix (mem1 + focus1) for Prompt Cache sharing.
    const sideCtx = sideThreadContextEntries(session, "u2", "a2_2");
    expect(sideCtx.find((e) => e.customType === GUIDE_BOOK_MEMORY)?.id).toBe(frozenEntry?.id);
  });

  it("keeps guidedTurnRecords anchored on spine after stepRevision, recovers revision-anchored bundles, and suppresses upgraded legacy ranges", () => {
    const toolTurn = (
      userId: string,
      parentId: string | null,
      callId: string,
      resultId: string,
      answerId: string,
      toolCallId: string,
      chapterIndex: number,
      title: string,
      answerText: string,
    ): PiSessionEntry[] => [
      entry(userId, parentId, "user", `Guide ${title}`),
      {
        type: "message",
        id: callId,
        parentId: userId,
        timestamp,
        message: { role: "assistant", content: [{ type: "toolCall", id: toolCallId, name: "guide_step", arguments: {} }], timestamp: 1 },
      },
      {
        type: "message",
        id: resultId,
        parentId: callId,
        timestamp,
        guide: { from: { chapterIndex, chapterTitle: title, block: 0 }, to: { chapterIndex, chapterTitle: title, block: 4 } },
        message: { role: "toolResult", toolCallId, toolName: "guide_step", content: [{ type: "text", text: `source ${title}` }], isError: false, timestamp: 1 },
      },
      entry(answerId, resultId, "assistant", answerText),
    ];

    const revEntry: PiSessionEntry = {
      type: "message",
      id: "rev_a1",
      parentId: "a1_1",
      timestamp,
      stepRevision: { targetAnchorId: "a1_1", revisionId: "rev-1", pace: "deep" },
      message: { role: "assistant", content: [{ type: "text", text: "Ch1 revised deep text" }] },
    };
    const legacyRangeRecap: PiSessionEntry = {
      type: "custom_message",
      id: "legacy_r",
      parentId: "a2_2",
      timestamp,
      customType: "guideRecap",
      content: "Legacy 0..1",
      display: true,
      details: { chapterIndex: 0, chapterTitle: "Chapter 1", throughChapterIndex: 1, throughChapterTitle: "Chapter 2", text: "Legacy combined text" },
    };
    const revAnchoredBundle: PiSessionEntry = {
      type: "guide_memory",
      id: "mem_rev",
      parentId: "rev_a1",
      timestamp,
      guideMemory: { kind: "chapter_bundle", anchorId: "rev_a1", runAnchorId: "u1", chapterIndex: 0, chapterTitle: "Chapter 1" },
      digest: { thesis: "Upgraded Ch1", milestone: "Ch1", points: ["P1"], anchors: [], quotes: [] },
    };
    const ch2Bundle: PiSessionEntry = {
      type: "guide_memory",
      id: "mem_ch2",
      parentId: "a2_2",
      timestamp,
      guideMemory: { kind: "chapter_bundle", anchorId: "a2_2", runAnchorId: "u2", chapterIndex: 1, chapterTitle: "Chapter 2" },
      digest: { thesis: "Upgraded Ch2", milestone: "Ch2", points: ["P2"], anchors: [], quotes: [] },
    };
    const ledgerOnlyBundle: PiSessionEntry = {
      type: "guide_memory",
      id: "mem_ledger_only",
      parentId: "a3_2",
      timestamp,
      guideMemory: { kind: "chapter_bundle", anchorId: "a3_2", runAnchorId: "u3", chapterIndex: 2, chapterTitle: "Chapter 3" },
      ledger: { arcSummary: "Full book arc", milestones: [], entities: [], openThreads: [], inferredFocus: [] },
    };

    const entries: PiSessionEntry[] = [
      ...toolTurn("u1", null, "a1_1", "tr1", "a1_2", "c1", 0, "Chapter 1", "Ch1 original"),
      ...toolTurn("u2", "a1_2", "a2_1", "tr2", "a2_2", "c2", 1, "Chapter 2", "Ch2 original"),
      legacyRangeRecap,
      ...toolTurn("u3", "legacy_r", "a3_1", "tr3", "a3_2", "c3", 2, "Chapter 3", "Ch3 original"),
      revEntry,
      revAnchoredBundle,
      ch2Bundle,
      ledgerOnlyBundle,
    ];
    const session = makeSession(entries, "a3_2");
    session.header.kind = "guided";

    // guidedTurnRecords uses revised text while keeping entryId on the spine (a1_2, NOT rev_a1).
    const records = guidedTurnRecords(session);
    expect(records[0].text).toBe("Ch1 revised deep text");
    expect(records[0].entryId).toBe("a1_2");

    // Revision-anchored bundle is recovered, legacy 0..1 recap is suppressed since 0 & 1 are both upgraded,
    // and ledger-only entry updates ledger without marking Ch3 as recapped.
    const snap = guideMemorySnapshot(session);
    expect(snap.digests["u1"]?.digest.thesis).toBe("Upgraded Ch1");
    expect(snap.digests["u2"]?.digest.thesis).toBe("Upgraded Ch2");
    expect(Object.values(snap.digests).some((d) => d.digest.legacy)).toBe(false);
    expect(snap.ledger?.entryId).toBe("mem_ledger_only");
    expect(guideRecapChapters(session).map((c) => c.chapterIndex).sort()).toEqual([0, 0, 1]);
    expect(guideRecapChapters(session).some((c) => c.chapterIndex === 2)).toBe(false);
  });

  it("preserves stopReason 'length' in visibleMessages for truncated answers", () => {
    const session = makeSession([
      entry("u1", null, "user", "Explain this chapter", 1),
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp: ts(2),
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Truncated explanation..." }],
          stopReason: "length",
          timestamp: 2,
        },
      },
    ], "a1");
    expect(visibleMessages(session)).toEqual([
      { role: "user", content: "Explain this chapter" },
      {
        role: "assistant",
        content: "Truncated explanation...",
        blocks: [{ type: "text", text: "Truncated explanation..." }],
        stopReason: "length",
      },
    ]);
  });
});
