import { describe, expect, it, vi } from "vitest";
import {
  acquireScopedGlobalFetch,
  APP_USER_AGENT,
  createGuardedNativeFetch,
  DEFAULT_CONNECT_TIMEOUT_MS,
  isAllowedRedirectTarget,
} from "./native-fetch";

describe("createGuardedNativeFetch", () => {
  it("uses the native adapter for the configured origin, sets connectTimeout, and disables plugin redirects", async () => {
    const response = new Response("ok", { status: 200 });
    const fetchImpl = vi.fn(async () => response);
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl,
    });

    const res = await guarded("https://models.example.test/v1/chat/completions", {
      method: "POST",
    });
    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toBe("ok");
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://models.example.test/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        maxRedirections: 0,
        connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
      }),
    );
  });

  it("clears Origin, sets Litera User-Agent, and strips browser/Stainless headers", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://api.anthropic.com",
      provider: "anthropic",
      fetchImpl,
    });

    const callerHeaders = new Headers({
      "x-api-key": "sk-ant-test",
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "interleaved-thinking-2025-05-14",
      "anthropic-dangerous-direct-browser-access": "true",
      "X-Stainless-Runtime": "browser:chrome",
      "X-Stainless-OS": "Unknown",
      "X-Stainless-Lang": "js",
      "User-Agent": "pi (browser)",
      "Content-Type": "application/json",
    });

    await guarded("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: callerHeaders,
    });

    const sentInit = fetchImpl.mock.calls[0]?.[1];
    const sentHeaders = new Headers(sentInit?.headers);

    expect(APP_USER_AGENT).toMatch(/^Litera\/\d+\.\d+\.\d+$/);
    expect(sentHeaders.get("origin")).toBe("");
    expect(sentHeaders.get("user-agent")).toBe(APP_USER_AGENT);
    expect(sentHeaders.has("anthropic-dangerous-direct-browser-access")).toBe(false);
    expect(sentHeaders.has("x-stainless-runtime")).toBe(false);
    expect(sentHeaders.has("x-stainless-os")).toBe(false);
    expect(sentHeaders.has("x-stainless-lang")).toBe(false);
    expect(sentHeaders.get("x-api-key")).toBe("sk-ant-test");
    expect(sentHeaders.get("anthropic-version")).toBe("2023-06-01");
    expect(sentHeaders.get("anthropic-beta")).toBe("interleaved-thinking-2025-05-14");
    expect(sentHeaders.get("content-type")).toBe("application/json");
    expect(sentHeaders.has("http-referer")).toBe(false);
    expect(sentHeaders.has("x-title")).toBe(false);
    // Caller's Headers instance is never mutated.
    expect(callerHeaders.get("user-agent")).toBe("pi (browser)");
    expect(callerHeaders.has("x-stainless-os")).toBe(true);
  });

  it("replaces missing or Node-style pi User-Agent and preserves explicit custom User-Agent", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      userAgent: "Litera/9.9.9",
      fetchImpl,
    });

    await guarded("https://models.example.test/v1/chat/completions");
    await guarded("https://models.example.test/v1/chat/completions", {
      headers: { "User-Agent": "pi (linux 6.8.0; x64)" },
    });
    await guarded("https://models.example.test/v1/chat/completions", {
      headers: { "User-Agent": "CustomClient/1.0" },
    });

    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get("user-agent")).toBe("Litera/9.9.9");
    expect(new Headers(fetchImpl.mock.calls[1]?.[1]?.headers).get("user-agent")).toBe("Litera/9.9.9");
    expect(new Headers(fetchImpl.mock.calls[2]?.[1]?.headers).get("user-agent")).toBe("CustomClient/1.0");
  });

  it("normalizes headers carried on a Request input", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl,
    });

    const request = new Request("https://models.example.test/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-token",
        "X-Stainless-Arch": "unknown",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    });

    await guarded(request);

    const sentHeaders = new Headers(fetchImpl.mock.calls[0]?.[1]?.headers);
    expect(sentHeaders.get("authorization")).toBe("Bearer test-token");
    expect(sentHeaders.get("origin")).toBe("");
    expect(sentHeaders.get("user-agent")).toBe(APP_USER_AGENT);
    expect(sentHeaders.has("x-stainless-arch")).toBe(false);
    expect(sentHeaders.has("anthropic-dangerous-direct-browser-access")).toBe(false);
  });

  it("adds OpenRouter attribution headers only for the openrouter provider", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const openrouterFetch = createGuardedNativeFetch({
      baseUrl: "https://openrouter.ai/api/v1",
      provider: "openrouter",
      fetchImpl,
    });
    const openaiFetch = createGuardedNativeFetch({
      baseUrl: "https://api.openai.com/v1",
      provider: "openai",
      fetchImpl,
    });

    await openrouterFetch("https://openrouter.ai/api/v1/chat/completions");
    await openaiFetch("https://api.openai.com/v1/chat/completions");

    const openrouterHeaders = new Headers(fetchImpl.mock.calls[0]?.[1]?.headers);
    expect(openrouterHeaders.get("http-referer")).toBe("https://github.com/MaplumeX/Litera");
    expect(openrouterHeaders.get("x-title")).toBe("Litera");

    const openaiHeaders = new Headers(fetchImpl.mock.calls[1]?.[1]?.headers);
    expect(openaiHeaders.has("http-referer")).toBe(false);
    expect(openaiHeaders.has("x-title")).toBe(false);
  });

  it("rejects another origin before invoking the native adapter", async () => {
    const fetchImpl = vi.fn();
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl,
    });

    await expect(guarded("https://evil.example/v1/chat/completions"))
      .rejects.toThrow("不在当前提供商允许范围内");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects non-http provider URLs", () => {
    expect(() => createGuardedNativeFetch({ baseUrl: "file:///tmp/key" }))
      .toThrow("必须使用 HTTP(S)");
  });

  it("does not echo request secrets when native fetch fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("connection refused");
    });
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl,
    });

    const error = await guarded("https://models.example.test/v1/chat/completions", {
      headers: { Authorization: "Bearer secret-key" },
    }).catch((caught: unknown) => caught);
    expect(String(error)).toContain("模型网络请求失败");
    expect(String(error)).not.toContain("secret-key");
  });

  it("redacts malformed request URLs", async () => {
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl: vi.fn(),
    });
    const error = await guarded("not a url?api_key=secret-key").catch((caught: unknown) => caught);
    expect(String(error)).toContain("请求地址无效");
    expect(String(error)).not.toContain("secret-key");
  });

  it("preserves AbortError instead of masking aborts as network failures", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const fetchImpl = vi.fn();
    const guarded = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl,
    });

    const err1 = await guarded("https://models.example.test/v1/chat/completions", {
      signal: preAborted.signal,
    }).catch((caught: unknown) => caught);
    expect(err1).toBeInstanceOf(Error);
    expect((err1 as Error).name).toBe("AbortError");
    expect(fetchImpl).not.toHaveBeenCalled();

    const inFlight = new AbortController();
    const abortingFetch = vi.fn((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("Request cancelled")), { once: true });
      }),
    );
    const guarded2 = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl: abortingFetch,
    });
    const pending = guarded2("https://models.example.test/v1/chat/completions", {
      signal: inFlight.signal,
    });
    inFlight.abort();
    const err2 = await pending.catch((caught: unknown) => caught);
    expect(err2).toBeInstanceOf(Error);
    expect((err2 as Error).name).toBe("AbortError");
  });

  it("times out stalled response headers and stalled response streams", async () => {
    let headerSignalAborted = false;
    const hangingHeaderFetch = vi.fn((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          headerSignalAborted = true;
          reject(new Error("Request cancelled"));
        }, { once: true });
      }),
    );
    const guardedHeader = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl: hangingHeaderFetch,
      responseTimeoutMs: 30,
    });
    const headerErr = await guardedHeader("https://models.example.test/v1/chat/completions")
      .catch((caught: unknown) => caught);
    expect(headerSignalAborted).toBe(true);
    expect(String(headerErr)).toContain("request timeout");

    // Stream emits one chunk then stalls past streamIdleTimeoutMs.
    let streamAborted = false;
    const stallingStreamFetch = vi.fn(async (_input: unknown, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => { streamAborted = true; }, { once: true });
      let sentFirst = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sentFirst) {
            sentFirst = true;
            controller.enqueue(new TextEncoder().encode("data: hi\n\n"));
            return;
          }
          return new Promise<void>(() => {});
        },
      });
      return new Response(body, { status: 200 });
    });
    const guardedStream = createGuardedNativeFetch({
      baseUrl: "https://models.example.test/v1",
      fetchImpl: stallingStreamFetch,
      streamIdleTimeoutMs: 30,
    });
    const res = await guardedStream("https://models.example.test/v1/chat/completions");
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe("data: hi\n\n");
    const idleErr = await reader.read().catch((caught: unknown) => caught);
    expect(streamAborted).toBe(true);
    expect(String(idleErr)).toContain("stream idle timeout");
  });

  it("classifies TLS, DNS, and timeout transport errors without leaking secrets", async () => {
    const runWith = async (rawMessage: string) => {
      const guarded = createGuardedNativeFetch({
        baseUrl: "https://models.example.test/v1",
        fetchImpl: vi.fn(async () => { throw new Error(rawMessage); }),
      });
      return guarded("https://models.example.test/v1/chat/completions").catch((caught: unknown) => String(caught));
    };

    const tlsErr = await runWith("invalid peer certificate for https://models.example.test/?key=sk-secret");
    expect(tlsErr).toContain("tls_error");
    expect(tlsErr).not.toContain("sk-secret");

    const dnsErr = await runWith("dns error: failed to lookup address information for secret.host");
    expect(dnsErr).toContain("network error: dns");
    expect(dnsErr).not.toContain("secret.host");

    const timeoutErr = await runWith("operation timed out for https://models.example.test?key=sk-secret");
    expect(timeoutErr).toContain("request timeout");
    expect(timeoutErr).not.toContain("sk-secret");
  });

  it("follows bounded same-origin and http->https redirects while blocking cross-origin and downgrades", async () => {
    expect(isAllowedRedirectTarget(new URL("http://relay.test/v1"), new URL("https://relay.test/v1/chat"))).toBe(true);
    expect(isAllowedRedirectTarget(new URL("https://relay.test/v1"), new URL("https://relay.test/v2/chat"))).toBe(true);
    expect(isAllowedRedirectTarget(new URL("https://relay.test/v1"), new URL("http://relay.test/v1/chat"))).toBe(false);
    expect(isAllowedRedirectTarget(new URL("https://relay.test/v1"), new URL("https://evil.test/v1/chat"))).toBe(false);

    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { Location: "https://relay.test/v2/chat/completions" } }))
      .mockResolvedValueOnce(new Response("ok-after-redirect", { status: 200 }));
    const guarded = createGuardedNativeFetch({
      baseUrl: "http://relay.test/v1",
      fetchImpl,
    });
    const res = await guarded("http://relay.test/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "m" }),
      headers: { Authorization: "Bearer tok" },
    });
    await expect(res.text()).resolves.toBe("ok-after-redirect");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://relay.test/v2/chat/completions");
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ model: "m" }),
      maxRedirections: 0,
    });

    // Cross-origin redirect must be rejected without echoing the Location URL.
    const crossOriginFetch = vi.fn().mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { Location: "https://evil.example/steal?token=secret" } }),
    );
    const guardedCross = createGuardedNativeFetch({
      baseUrl: "https://relay.test/v1",
      fetchImpl: crossOriginFetch,
    });
    const crossErr = await guardedCross("https://relay.test/v1/chat/completions")
      .catch((caught: unknown) => String(caught));
    expect(crossErr).toContain("redirect_blocked");
    expect(crossErr).not.toContain("evil.example");
    expect(crossErr).not.toContain("secret");
  });
});

describe("acquireScopedGlobalFetch", () => {
  it("routes only matching origins to the guarded fetch and restores globalThis.fetch on release", async () => {
    const original = globalThis.fetch;
    const passthrough = vi.fn(async () => new Response("passthrough"));
    const guarded = vi.fn(async () => new Response("guarded"));
    globalThis.fetch = passthrough as typeof globalThis.fetch;
    try {
      const release = acquireScopedGlobalFetch("https://generativelanguage.googleapis.com/v1beta", guarded);
      try {
        await expect((await globalThis.fetch("https://generativelanguage.googleapis.com/v1beta/models")).text())
          .resolves.toBe("guarded");
        await expect((await globalThis.fetch("https://other.example/resource")).text())
          .resolves.toBe("passthrough");
        expect(guarded).toHaveBeenCalledTimes(1);
        expect(passthrough).toHaveBeenCalledTimes(1);
      } finally {
        release();
      }
      expect(globalThis.fetch).toBe(passthrough);
    } finally {
      globalThis.fetch = original;
    }
  });
});
