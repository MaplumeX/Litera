import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type { FetchFunction } from "@earendil-works/pi-ai";

const OPENROUTER_REFERER = "https://github.com/MaplumeX/Litera";
const OPENROUTER_TITLE = "Litera";
const PI_DEFAULT_USER_AGENT = /^pi \([^)]+\)$/;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_RESPONSE_TIMEOUT_MS = 90_000;
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_REDIRECTS = 3;

export const APP_USER_AGENT =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__.trim()
    ? `Litera/${__APP_VERSION__.trim()}`
    : "Litera";

export interface NativeFetchOptions {
  baseUrl: string;
  provider?: string;
  userAgent?: string;
  fetchImpl?: typeof tauriFetch;
  /** TCP/TLS connect timeout passed to the native Rust HTTP client (ms). */
  connectTimeoutMs?: number;
  /** Maximum time to wait for response headers across all redirects (ms). */
  responseTimeoutMs?: number;
  /** Maximum idle gap between chunks while reading a streaming response body (ms). */
  streamIdleTimeoutMs?: number;
  /** Maximum safe (same-origin or same-host http->https) redirects to follow. */
  maxRedirects?: number;
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error) {
    if (error.name === "AbortError") return true;
    // `@tauri-apps/plugin-http` rejects with `Error("Request cancelled")` on signal abort.
    if (/request cancelled|aborted/i.test(error.message)) return true;
  }
  if (typeof error === "string" && /request cancelled|aborted/i.test(error)) return true;
  return false;
}

function createTimeoutError(phase: "response" | "stream_idle"): Error {
  return phase === "stream_idle"
    ? new Error("模型响应超时（流式输出长时间无响应） (stream idle timeout)")
    : new Error("模型网络请求超时，请检查网络或稍后重试 (request timeout)");
}

function createRedirectBlockedError(reason: "disallowed" | "too_many" | "unreplayable"): Error {
  if (reason === "too_many") {
    return new Error("模型服务重定向次数过多，请检查提供商地址 (redirect_blocked)");
  }
  if (reason === "unreplayable") {
    return new Error("模型服务重定向后无法重放请求体，请使用最终接口地址 (redirect_blocked)");
  }
  return new Error("模型服务返回了不被允许的重定向，请检查提供商地址 (redirect_blocked)");
}

const TIMEOUT_ERROR_PATTERN = /timed? ?out|timeout|deadline/i;
const TLS_ERROR_PATTERN = /certificate|cert_|tls|ssl|handshake|unknown issuer|self[- ]signed|expired cert|webpki|invalid peer/i;
const DNS_ERROR_PATTERN = /\bdns\b|getaddrinfo|enotfound|eai_again|failed to lookup|name or service not known|no such host|nodename nor servname/i;
const REDIRECT_ERROR_PATTERN = /redirect_blocked|too many redirects|redirect/i;

/**
 * Normalize a native fetch error without echoing raw SDK/reqwest strings that
 * could contain URLs, query parameters, headers, or credentials.
 *
 * Transient errors intentionally include English markers (`timeout`,
 * `network error`) so pi-ai's retry classifier recognizes them, whereas
 * deterministic errors (`tls_error`, `redirect_blocked`) fail fast.
 */
function classifyNativeFetchError(error: unknown): Error {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
  if (REDIRECT_ERROR_PATTERN.test(raw)) {
    return createRedirectBlockedError("disallowed");
  }
  if (TIMEOUT_ERROR_PATTERN.test(raw)) {
    return createTimeoutError("response");
  }
  if (TLS_ERROR_PATTERN.test(raw)) {
    return new Error("模型服务 TLS/SSL 证书校验失败，请检查提供商地址或代理配置 (tls_error)");
  }
  if (DNS_ERROR_PATTERN.test(raw)) {
    return new Error("模型网络请求失败：无法解析提供商域名 (network error: dns)");
  }
  return new Error("模型网络请求失败，请检查提供商地址与网络连接 (network error)");
}

function parseAllowedBase(baseUrl: string): URL {
  let parsed: URL;
  try { parsed = new URL(baseUrl); } catch { throw new Error("模型服务地址无效"); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("模型服务地址必须使用 HTTP(S)");
  }
  return parsed;
}

function requestUrl(input: URL | RequestInfo): URL {
  try {
    if (input instanceof Request) return new URL(input.url);
    return new URL(String(input));
  } catch {
    throw new Error("模型请求地址无效");
  }
}

/**
 * Only allow redirects that stay on the same origin or upgrade the exact same
 * host from `http:` to `https:` (without downgrading or crossing hosts).
 */
export function isAllowedRedirectTarget(allowedBase: URL, target: URL): boolean {
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return false;
  }
  if (target.origin === allowedBase.origin) {
    return true;
  }
  if (
    allowedBase.protocol === "http:" &&
    target.protocol === "https:" &&
    target.hostname === allowedBase.hostname &&
    target.port === allowedBase.port
  ) {
    return true;
  }
  return false;
}

function normalizeHeaders(
  input: URL | RequestInfo,
  init: RequestInit | undefined,
  provider: string | undefined,
  userAgent: string,
): Headers {
  const source =
    init?.headers != null
      ? init.headers
      : input instanceof Request
        ? input.headers
        : undefined;
  const headers = new Headers(source);

  // Strip browser-direct-access and Stainless SDK telemetry headers that leak
  // an inaccurate WebView environment.
  headers.delete("anthropic-dangerous-direct-browser-access");
  for (const name of Array.from(headers.keys())) {
    if (name.startsWith("x-stainless-")) {
      headers.delete(name);
    }
  }

  // With tauri-plugin-http's `unsafe-headers` feature enabled, an explicit
  // empty Origin instructs the plugin to omit Origin completely instead of
  // injecting `Origin: tauri://localhost`.
  headers.set("origin", "");

  const existingUa = headers.get("user-agent")?.trim();
  if (!existingUa || PI_DEFAULT_USER_AGENT.test(existingUa)) {
    headers.set("user-agent", userAgent);
  }

  if (provider === "openrouter") {
    if (!headers.has("http-referer")) {
      headers.set("http-referer", OPENROUTER_REFERER);
    }
    if (!headers.has("x-title")) {
      headers.set("x-title", OPENROUTER_TITLE);
    }
  }

  return headers;
}

function isReadableStreamBody(body: BodyInit | null | undefined): boolean {
  return typeof ReadableStream !== "undefined" && body instanceof ReadableStream;
}

function wrapResponseWithIdleTimeout(
  response: Response,
  idleTimeoutMs: number,
  attemptController: AbortController,
  callerSignal: AbortSignal | undefined,
  detachCaller: () => void,
): Response {
  const sourceBody = response.body;
  if (!sourceBody || !(idleTimeoutMs > 0) || NULL_BODY_STATUSES.has(response.status)) {
    detachCaller();
    return response;
  }

  const reader = sourceBody.getReader();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let cleaned = false;
  let onStreamAbort: (() => void) | undefined;

  const cleanup = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    if (!cleaned) {
      cleaned = true;
      if (onStreamAbort) {
        callerSignal?.removeEventListener("abort", onStreamAbort);
      }
      detachCaller();
    }
  };

  const guardedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      onStreamAbort = () => {
        cleanup();
        attemptController.abort(callerSignal?.reason);
        void reader.cancel().catch(() => {});
        try {
          controller.error(createAbortError());
        } catch {
          // Stream already closed or errored.
        }
      };
      if (callerSignal?.aborted) {
        onStreamAbort();
        return;
      }
      callerSignal?.addEventListener("abort", onStreamAbort, { once: true });
    },
    pull(controller) {
      return new Promise<void>((resolve) => {
        let doneThisPull = false;
        const finishPull = () => {
          if (doneThisPull) return false;
          doneThisPull = true;
          if (idleTimer !== undefined) {
            clearTimeout(idleTimer);
            idleTimer = undefined;
          }
          return true;
        };

        idleTimer = setTimeout(() => {
          if (!finishPull()) return;
          cleanup();
          attemptController.abort();
          void reader.cancel().catch(() => {});
          try {
            controller.error(createTimeoutError("stream_idle"));
          } catch {
            // Stream already closed or errored.
          }
          resolve();
        }, idleTimeoutMs);

        reader.read().then(
          ({ done, value }) => {
            if (!finishPull()) return;
            if (done) {
              cleanup();
              try {
                controller.close();
              } catch {
                // Stream already closed.
              }
            } else if (value !== undefined) {
              try {
                controller.enqueue(value);
              } catch {
                // Stream already closed or errored.
              }
            }
            resolve();
          },
          (error) => {
            if (!finishPull()) return;
            cleanup();
            const normalized =
              callerSignal?.aborted || isAbortError(error)
                ? createAbortError()
                : classifyNativeFetchError(error);
            try {
              controller.error(normalized);
            } catch {
              // Stream already closed or errored.
            }
            resolve();
          },
        );
      });
    },
    cancel(reason) {
      cleanup();
      attemptController.abort();
      return reader.cancel(reason).catch(() => {});
    },
  });

  const wrapped = new Response(guardedStream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  if (response.url) {
    Object.defineProperty(wrapped, "url", { value: response.url, writable: false });
  }
  return wrapped;
}

/**
 * Pi providers receive this function instead of WebView `fetch`.
 *
 * Tauri's HTTP plugin performs the request in Rust, avoiding WebView CORS. The
 * runtime guard is deliberately stricter than the plugin capability: a model
 * request may only target the origin selected by the Rust-owned configuration
 * (or follow bounded same-origin / same-host HTTP->HTTPS redirects), enforces
 * connect/response/stream-idle timeouts, and preserves `AbortError` semantics.
 */
export function createGuardedNativeFetch(options: NativeFetchOptions): FetchFunction {
  const allowedBase = parseAllowedBase(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? tauriFetch;
  const userAgent = options.userAgent ?? APP_USER_AGENT;
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const responseTimeoutMs = options.responseTimeoutMs ?? DEFAULT_RESPONSE_TIMEOUT_MS;
  const streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  const maxRedirects = Math.max(0, Math.floor(options.maxRedirects ?? DEFAULT_MAX_REDIRECTS));

  return async (input, init) => {
    const initialUrl = requestUrl(input);
    if (
      (initialUrl.protocol !== "http:" && initialUrl.protocol !== "https:") ||
      initialUrl.origin !== allowedBase.origin
    ) {
      throw new Error("模型请求地址不在当前提供商允许范围内");
    }

    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (callerSignal?.aborted) {
      throw createAbortError();
    }

    const baseHeaders = normalizeHeaders(input, init, options.provider, userAgent);
    const initialMethod = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const deadline = responseTimeoutMs > 0 ? Date.now() + responseTimeoutMs : 0;

    let currentInput: URL | RequestInfo = input;
    let currentUrl = initialUrl;
    let currentMethod = initialMethod;
    let currentBody: BodyInit | null | undefined = init?.body;
    let currentHeaders = baseHeaders;
    let redirectCount = 0;

    for (;;) {
      if (callerSignal?.aborted) {
        throw createAbortError();
      }

      const attemptController = new AbortController();
      const onCallerAbort = () => attemptController.abort(callerSignal?.reason);
      callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
      const detachCaller = () => callerSignal?.removeEventListener("abort", onCallerAbort);

      let responseTimedOut = false;
      let responseTimer: ReturnType<typeof setTimeout> | undefined;
      if (deadline > 0) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          detachCaller();
          throw createTimeoutError("response");
        }
        responseTimer = setTimeout(() => {
          responseTimedOut = true;
          attemptController.abort();
        }, remainingMs);
      }

      let response: Response;
      try {
        const requestInit: RequestInit & { maxRedirections?: number; connectTimeout?: number } = {
          ...init,
          ...(redirectCount > 0 ? { method: currentMethod, body: currentBody } : {}),
          headers: currentHeaders,
          signal: attemptController.signal,
          // Always disable automatic plugin redirects so credentials can never
          // cross origins; safe redirects are verified and followed manually below.
          maxRedirections: 0,
          ...(connectTimeoutMs > 0 ? { connectTimeout: connectTimeoutMs } : {}),
        };
        response = await fetchImpl(currentInput, requestInit);
      } catch (error) {
        if (responseTimer !== undefined) clearTimeout(responseTimer);
        detachCaller();
        if (callerSignal?.aborted) {
          throw createAbortError();
        }
        if (responseTimedOut) {
          throw createTimeoutError("response");
        }
        if (isAbortError(error)) {
          throw createAbortError();
        }
        throw classifyNativeFetchError(error);
      }
      if (responseTimer !== undefined) clearTimeout(responseTimer);

      const location = response.headers.get("location");
      if (REDIRECT_STATUSES.has(response.status) && location) {
        detachCaller();
        void response.body?.cancel?.().catch(() => {});

        if (redirectCount >= maxRedirects) {
          throw createRedirectBlockedError(maxRedirects === 0 ? "disallowed" : "too_many");
        }

        let targetUrl: URL;
        try {
          targetUrl = new URL(location, currentUrl);
        } catch {
          throw createRedirectBlockedError("disallowed");
        }

        if (!isAllowedRedirectTarget(allowedBase, targetUrl)) {
          throw createRedirectBlockedError("disallowed");
        }

        const nextHeaders = new Headers(currentHeaders);
        if (response.status === 303 && currentMethod !== "GET" && currentMethod !== "HEAD") {
          currentMethod = "GET";
          currentBody = undefined;
          nextHeaders.delete("content-length");
          nextHeaders.delete("content-type");
        } else {
          if (currentInput instanceof Request && init?.body === undefined && currentInput.body !== null) {
            throw createRedirectBlockedError("unreplayable");
          }
          if (isReadableStreamBody(currentBody)) {
            throw createRedirectBlockedError("unreplayable");
          }
        }

        currentInput = targetUrl.toString();
        currentUrl = targetUrl;
        currentHeaders = nextHeaders;
        redirectCount += 1;
        continue;
      }

      return wrapResponseWithIdleTimeout(
        response,
        streamIdleTimeoutMs,
        attemptController,
        callerSignal,
        detachCaller,
      );
    }
  };
}

// ============================================================================
// Scoped global fetch bridge for adapters that cannot accept a custom `fetch`
// (specifically `@earendil-works/pi-ai/api/google-generative-ai` / `@google/genai`).
// ============================================================================

let originalGlobalFetch: typeof globalThis.fetch | null = null;
let installedDispatcher: typeof globalThis.fetch | null = null;
const scopedFetchRoutes = new Map<string, FetchFunction[]>();

function tryParseHttpOrigin(input: URL | RequestInfo): string | null {
  try {
    const url = input instanceof Request ? new URL(input.url) : new URL(String(input));
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

function installGlobalFetchDispatcher(): void {
  if (typeof globalThis.fetch !== "function") return;
  if (installedDispatcher !== null && globalThis.fetch === installedDispatcher) return;
  const original = globalThis.fetch;
  originalGlobalFetch = original;
  const dispatcher = ((input: URL | RequestInfo, init?: RequestInit) => {
    const origin = tryParseHttpOrigin(input);
    if (origin) {
      const stack = scopedFetchRoutes.get(origin);
      const handler = stack?.[stack.length - 1];
      if (handler) {
        return handler(input, init);
      }
    }
    return original(input, init);
  }) as typeof globalThis.fetch;
  installedDispatcher = dispatcher;
  globalThis.fetch = dispatcher;
}

function restoreGlobalFetchIfUnused(): void {
  if (scopedFetchRoutes.size === 0 && originalGlobalFetch !== null) {
    if (globalThis.fetch === installedDispatcher) {
      globalThis.fetch = originalGlobalFetch;
    }
    originalGlobalFetch = null;
    installedDispatcher = null;
  }
}

/**
 * Temporarily route `globalThis.fetch` calls targeting `baseUrl`'s origin
 * through `guardedFetch` until the returned release callback is invoked.
 * All other origins and non-HTTP URLs pass through untouched to the original
 * `globalThis.fetch`. Reference-counted so concurrent requests stay isolated.
 */
export function acquireScopedGlobalFetch(baseUrl: string, guardedFetch: FetchFunction): () => void {
  if (typeof globalThis.fetch !== "function") return () => {};
  const origin = parseAllowedBase(baseUrl).origin;
  installGlobalFetchDispatcher();
  const stack = scopedFetchRoutes.get(origin) ?? [];
  stack.push(guardedFetch);
  scopedFetchRoutes.set(origin, stack);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = scopedFetchRoutes.get(origin);
    if (current) {
      const idx = current.lastIndexOf(guardedFetch);
      if (idx >= 0) current.splice(idx, 1);
      if (current.length === 0) scopedFetchRoutes.delete(origin);
    }
    restoreGlobalFetchIfUnused();
  };
}
