import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@/lib/i18n";
import { classifyPromptError } from "./prompt-error";

afterEach(() => {
  setLocale("zh-CN");
});

describe("classifyPromptError", () => {
  it("classifies auth failures", () => {
    for (const message of [
      "Request failed with status code 401",
      "401: Incorrect API key provided",
      "403 status code (no body)",
      "invalid api key",
      "Unauthorized",
    ]) {
      expect(classifyPromptError(new Error(message)).code).toBe("auth");
    }
    expect(classifyPromptError(new Error("Request failed with status code 401")).message).toBe("API Key 无效或无权限，请检查模型配置");
  });

  it("classifies a model that rejects image input", () => {
    for (const message of [
      "400 Invalid content type. image_url is only supported by certain models.",
      "400: unknown variant `image_url`, expected `text`",
      "400 This model does not support image input",
      "400: Qwen/Qwen3-8B is not a multimodal model",
      "Vision input is not supported for this model",
    ]) {
      expect(classifyPromptError(new Error(message)).code).toBe("image_unsupported");
    }
    expect(classifyPromptError(new Error("400 This model does not support image input")).message).toBe("当前模型不接受图片输入，请在模型配置中关闭“支持图片输入”");
  });

  it("classifies rate limiting", () => {
    for (const message of ["429 Too Many Requests", "429: rate limit exceeded", "insufficient_quota: You exceeded your current quota"]) {
      expect(classifyPromptError(new Error(message)).code).toBe("rate_limited");
    }
    expect(classifyPromptError(new Error("429 Too Many Requests")).message).toBe("请求过于频繁或配额不足，请稍后重试");
  });

  it("classifies server errors", () => {
    for (const message of ["503 Service Unavailable", "500: Internal server error", "Bad Gateway (502): upstream", "Provider is overloaded"]) {
      expect(classifyPromptError(new Error(message)).code).toBe("server");
    }
    expect(classifyPromptError(new Error("503 Service Unavailable")).message).toBe("模型服务暂时不可用，请稍后重试");
  });

  it("classifies network failures", () => {
    for (const message of [
      "fetch failed",
      "模型网络请求失败，请检查提供商地址与网络连接",
      "getaddrinfo ENOTFOUND api.example.com",
      "socket hang up",
      "Connection error",
    ]) {
      expect(classifyPromptError(new Error(message)).code).toBe("network");
    }
    expect(classifyPromptError(new Error("fetch failed")).message).toBe("网络连接失败，请检查网络与提供商地址");
  });

  it("classifies context overflow", () => {
    for (const message of [
      "prompt is too long: 213462 tokens > 200000 maximum",
      "Your input exceeds the context window of this model",
      "Input length (265330) exceeds model's maximum context length (262144).",
      "413 request_too_large",
    ]) {
      expect(classifyPromptError(new Error(message)).code).toBe("context_overflow");
    }
    expect(classifyPromptError(new Error("prompt is too long: 213462 tokens")).message).toBe("对话过长，请开启新会话或压缩上下文");
  });

  it("falls back to unknown without echoing the raw error text", () => {
    const raw = "Secret leak https://api.example.com/v1?key=sk-abc123 weird failure";
    const result = classifyPromptError(new Error(raw));
    expect(result.code).toBe("unknown");
    expect(result.message).toBe("模型请求失败，请检查配置后重试");
    expect(result.message).not.toContain(raw);
  });

  it("classifies missing model and bad request errors", () => {
    for (const message of [
      "404: The model `gpt-nope` does not exist",
      "404 Not Found",
      "model not found",
    ]) {
      expect(classifyPromptError(new Error(message)).code).toBe("model_not_found");
    }
    expect(classifyPromptError(new Error("404: model not found")).message).toBe(
      "所选模型不存在或暂不可用，请检查模型名称",
    );

    for (const message of ["400 Bad Request", "unsupported parameter: reasoning_effort"]) {
      expect(classifyPromptError(new Error(message)).code).toBe("bad_request");
    }
    expect(classifyPromptError(new Error("400 Bad Request")).message).toBe(
      "请求参数不被当前模型支持，请检查模型配置",
    );
  });

  it("localizes classified messages using the active locale", () => {
    setLocale("en");
    expect(classifyPromptError(new Error("401 Unauthorized")).message).toBe(
      "Invalid or unauthorized API key. Please check your model settings.",
    );
    expect(classifyPromptError(new Error("404: model not found")).message).toBe(
      "Selected model not found or unavailable. Please check the model ID.",
    );
  });

  it("classifies timeout, TLS, and redirect transport failures distinctly", () => {
    expect(classifyPromptError(new Error("模型网络请求超时 (request timeout)")).code).toBe("timeout");
    expect(classifyPromptError(new Error("模型响应超时 (stream idle timeout)")).code).toBe("timeout");
    expect(classifyPromptError(new Error("模型服务 TLS/SSL 证书校验失败 (tls_error)")).code).toBe("tls");
    expect(classifyPromptError(new Error("模型服务返回了不被允许的重定向 (redirect_blocked)")).code).toBe("redirect");

    setLocale("en");
    expect(classifyPromptError(new Error("request timeout")).message).toContain("timed out");
    expect(classifyPromptError(new Error("tls_error")).message).toContain("TLS/SSL");
    expect(classifyPromptError(new Error("redirect_blocked")).message).toContain("redirect");
  });

  it("handles non-Error inputs", () => {
    expect(classifyPromptError("429 Too Many Requests").code).toBe("rate_limited");
    expect(classifyPromptError(undefined).code).toBe("unknown");
  });
});