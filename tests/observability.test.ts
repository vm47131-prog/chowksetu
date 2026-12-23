import { describe, it, expect } from "vitest";
import {
  flushTracing,
  initTracing,
  isTracingEnabled,
  startSpan,
} from "@/lib/observability/trace";
import {
  maskMobile,
  sanitizeAttributes,
  sanitizeError,
  sanitizeString,
} from "@/lib/observability/sanitize";

describe("observability sanitization", () => {
  it("masks Indian mobile numbers in text and attributes", () => {
    expect(maskMobile("+91-90000-00001")).toBe("90****0001");
    expect(maskMobile("9000000001")).toBe("90****0001");
    expect(sanitizeString("Call customer on +91 98765 43210 now")).toBe(
      "Call customer on 98****3210 now",
    );
    expect(sanitizeString("Dusre number (9000000002) ki booking")).toBe(
      "Dusre number (90****0002) ki booking",
    );
    expect(
      sanitizeAttributes({
        mobile: "+91-90000-00001",
        contact_phone: "9876543210",
        session_authenticated: true,
      }),
    ).toEqual({
      mobile: "90****0001",
      contact_phone: "98****3210",
      session_authenticated: true,
    });
  });

  it("strips API keys, bearer tokens, and JWTs from strings and errors", () => {
    const raw =
      "failed key=AIzaSyA1234567890abcdef1234567890 and sk-or-v1-abcdefgh12345678 and gsk_abcdefgh1234 Authorization: Bearer abcdefghijklmnop";
    const sanitized = sanitizeString(raw);
    expect(sanitized).not.toContain("AIza");
    expect(sanitized).not.toContain("sk-or-");
    expect(sanitized).not.toContain("gsk_");
    expect(sanitized).not.toContain("abcdefghijklmnop");
    expect(sanitized).toContain("[REDACTED_KEY]");

    const error = sanitizeError(
      new Error("Gemini failed for AIzaSyA1234567890abcdef1234567890 mobile 9000000001"),
    );
    expect(error).not.toContain("AIza");
    expect(error).not.toContain("9000000001");
    expect(error).toContain("90****0001");
  });

  it("redacts sensitive attribute keys by name", () => {
    const sanitized = sanitizeAttributes({
      api_key: "AIzaSyA1234567890abcdef1234567890",
      authorization: "Bearer secret-token",
      FI_SECRET_KEY: "top-secret",
      tool_name: "search_workers_by_hub",
    });
    expect(sanitized.api_key).toBe("[REDACTED_KEY]");
    expect(sanitized.authorization).toBe("[REDACTED_KEY]");
    expect(sanitized.FI_SECRET_KEY).toBe("[REDACTED_KEY]");
    expect(sanitized.tool_name).toBe("search_workers_by_hub");
  });
});

describe("observability no-op safety", () => {
  it("is disabled unless TRACEAI_ENABLED and both FI keys are configured", () => {
    expect(isTracingEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      isTracingEnabled({
        TRACEAI_ENABLED: "true",
        FI_API_KEY: "key",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(
      isTracingEnabled({
        TRACEAI_ENABLED: "false",
        FI_API_KEY: "key",
        FI_SECRET_KEY: "secret",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(
      isTracingEnabled({
        TRACEAI_ENABLED: "true",
        FI_API_KEY: "key",
        FI_SECRET_KEY: "secret",
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it("returns safe no-op spans and idempotent init/flush when tracing is disabled", async () => {
    await initTracing({ TRACEAI_ENABLED: "false" } as NodeJS.ProcessEnv);
    await initTracing({ TRACEAI_ENABLED: "false" } as NodeJS.ProcessEnv);

    const span = startSpan("test.span", {
      mobile: "9000000001",
      "llm.provider": "groq",
    });
    expect(() => {
      span.setAttributes({ "chat.outcome": "success" });
      span.addEvent("something.happened", { ok: true });
      span.fail(new Error("ignored"));
      span.end();
      span.end();
    }).not.toThrow();
    expect(span.getContext()).toBeUndefined();

    await expect(flushTracing(20)).resolves.toBeUndefined();
  });

  it("keeps child spans safe even when given another no-op span as parent", () => {
    const parent = startSpan("parent");
    const child = startSpan("child", { key: "value" }, parent);
    expect(() => {
      child.setAttributes({ key: "updated" });
      child.addEvent("child.event");
      child.end();
    }).not.toThrow();
  });
});
