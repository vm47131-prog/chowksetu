import type { ProviderId } from "./config";
import { sanitizeError } from "../observability/sanitize";

export type LlmErrorKind =
  | "rate_limit"
  | "server"
  | "timeout"
  | "network"
  | "auth"
  | "invalid_request"
  | "not_found"
  | "aborted"
  | "unknown";

export type ErrorClassification = {
  kind: LlmErrorKind;
  status?: number;
  retryable: boolean;
  retryAfterMs?: number;
};

export class ProviderTimeoutError extends Error {
  readonly kind = "timeout" as const;

  constructor(message = "LLM provider timed out") {
    super(message);
    this.name = "ProviderTimeoutError";
  }
}

export class RequestAbortedError extends Error {
  readonly kind = "aborted" as const;

  constructor(message = "LLM request aborted") {
    super(message);
    this.name = "RequestAbortedError";
  }
}

export class LlmProviderError extends Error {
  readonly provider: ProviderId;
  readonly kind: LlmErrorKind;
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly attempt: number;

  constructor(input: {
    provider: ProviderId;
    kind: LlmErrorKind;
    message: string;
    status?: number;
    retryable: boolean;
    retryAfterMs?: number;
    attempt: number;
    cause?: unknown;
  }) {
    super(sanitizeError(input.message), input.cause ? { cause: input.cause } : undefined);
    this.name = "LlmProviderError";
    this.provider = input.provider;
    this.kind = input.kind;
    this.status = input.status;
    this.retryable = input.retryable;
    this.retryAfterMs = input.retryAfterMs;
    this.attempt = input.attempt;
  }
}

export type ProviderFailure = {
  provider: ProviderId;
  kind: LlmErrorKind;
  status?: number;
};

export class AllProvidersFailedError extends Error {
  readonly failures: ProviderFailure[];
  readonly lastError?: unknown;

  constructor(failures: ProviderFailure[], lastError?: unknown) {
    const detail = failures
      .map((failure) =>
        failure.status
          ? `${failure.provider}:${failure.kind}(${failure.status})`
          : `${failure.provider}:${failure.kind}`,
      )
      .join(", ");
    super(`All configured LLM providers failed (${detail})`, lastError ? { cause: lastError } : undefined);
    this.name = "AllProvidersFailedError";
    this.failures = failures;
    this.lastError = lastError;
  }
}

export class NoProvidersConfiguredError extends Error {
  constructor() {
    super(
      "GEMINI_API_KEY is required. Set GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in your environment or .env.local before running the live agent.",
    );
    this.name = "NoProvidersConfiguredError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getHeader(headers: unknown, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as { get?: unknown }).get === "function") {
    try {
      const value = (headers as { get: (key: string) => unknown }).get(name);
      if (typeof value === "string") return value;
    } catch {
      // ignore header getter failures
    }
  }
  if (isRecord(headers)) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === name.toLowerCase() && typeof value === "string") {
        return value;
      }
    }
  }
  return undefined;
}

function parseRetryAfterMs(headers: unknown): number | undefined {
  const raw = getHeader(headers, "retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const timestamp = Date.parse(raw);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - Date.now());
  }
  return undefined;
}

function findStatusInChain(error: unknown): number | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth++) {
    if (!isRecord(current) && !(current instanceof Error)) break;
    if (isRecord(current)) {
      const candidates = [
        current.status,
        current.statusCode,
        isRecord(current.response) ? current.response.status : undefined,
        isRecord(current.error) ? current.error.status : undefined,
      ];
      for (const candidate of candidates) {
        if (typeof candidate === "number" && candidate >= 100 && candidate <= 599) {
          return candidate;
        }
      }
    }
    if (isRecord(current)) {
      current = current.cause ?? current.error;
    } else {
      break;
    }
  }
  return undefined;
}

function findRetryAfterInChain(error: unknown): number | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth++) {
    if (!isRecord(current) && !(current instanceof Error)) break;
    if (isRecord(current)) {
      const direct = parseRetryAfterMs(current.headers);
      if (direct !== undefined) return direct;
      const responseHeaders = isRecord(current.response)
        ? parseRetryAfterMs(current.response.headers)
        : undefined;
      if (responseHeaders !== undefined) return responseHeaders;
      current = current.cause ?? current.error;
    } else {
      break;
    }
  }
  return undefined;
}

function collectErrorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth++) {
    if (current instanceof Error) {
      parts.push(current.name, current.message);
      current = (current as Error & { cause?: unknown }).cause;
      continue;
    }
    if (isRecord(current)) {
      if (typeof current.name === "string") parts.push(current.name);
      if (typeof current.message === "string") parts.push(current.message);
      if (typeof current.code === "string") parts.push(current.code);
      if (typeof current.type === "string") parts.push(current.type);
      current = current.cause ?? current.error;
      continue;
    }
    parts.push(String(current));
    break;
  }
  return parts.join(" ").toLowerCase();
}

function statusClassification(status: number): ErrorClassification {
  if (status === 429) return { kind: "rate_limit", status, retryable: true };
  if (status === 408) return { kind: "timeout", status, retryable: true };
  if (status === 401 || status === 403) return { kind: "auth", status, retryable: false };
  if (status === 404) return { kind: "not_found", status, retryable: false };
  if (status === 400 || status === 422) {
    return { kind: "invalid_request", status, retryable: false };
  }
  if (status >= 500 || status === 529) {
    return { kind: "server", status, retryable: true };
  }
  if (status >= 400) return { kind: "invalid_request", status, retryable: false };
  return { kind: "unknown", status, retryable: false };
}

export function classifyLlmError(error: unknown): ErrorClassification {
  if (error instanceof LlmProviderError) {
    return {
      kind: error.kind,
      status: error.status,
      retryable: error.retryable,
      retryAfterMs: error.retryAfterMs,
    };
  }
  if (error instanceof ProviderTimeoutError) {
    return { kind: "timeout", retryable: true };
  }
  if (error instanceof RequestAbortedError) {
    return { kind: "aborted", retryable: false };
  }

  const text = collectErrorText(error);
  const name = error instanceof Error ? error.name.toLowerCase() : "";
  const retryAfterMs = findRetryAfterInChain(error);

  if (name === "aborterror" || text.includes("requestabortederror") || text.includes("request was aborted")) {
    return { kind: "aborted", retryable: false };
  }

  const status = findStatusInChain(error);
  const fromStatus = status !== undefined ? statusClassification(status) : undefined;
  if (fromStatus) {
    return {
      ...fromStatus,
      retryAfterMs: fromStatus.kind === "rate_limit" ? retryAfterMs : undefined,
    };
  }

  if (
    text.includes("modelthrottled") ||
    text.includes("rate limit") ||
    text.includes("rate_limit") ||
    text.includes("too many requests") ||
    text.includes("resource_exhausted") ||
    text.includes("quota exceeded")
  ) {
    return { kind: "rate_limit", retryable: true, retryAfterMs };
  }

  if (
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("etimedout") ||
    text.includes("und_err_connect_timeout") ||
    text.includes("deadline_exceeded")
  ) {
    return { kind: "timeout", retryable: true };
  }

  if (
    text.includes("modelnetwork") ||
    text.includes("econnreset") ||
    text.includes("econnrefused") ||
    text.includes("enotfound") ||
    text.includes("eai_again") ||
    text.includes("fetch failed") ||
    text.includes("network error") ||
    text.includes("socket")
  ) {
    return { kind: "network", retryable: true };
  }

  if (
    text.includes("invalid api key") ||
    text.includes("incorrect api key") ||
    text.includes("unauthorized") ||
    text.includes("unauthenticated") ||
    text.includes("permission denied") ||
    text.includes("authentication")
  ) {
    return { kind: "auth", retryable: false };
  }

  if (
    text.includes("model_not_found") ||
    text.includes("does not exist") ||
    text.includes("not found")
  ) {
    return { kind: "not_found", retryable: false };
  }

  if (
    text.includes("invalid_request") ||
    text.includes("invalid argument") ||
    text.includes("bad request") ||
    text.includes("context_length")
  ) {
    return { kind: "invalid_request", retryable: false };
  }

  if (
    text.includes("internal server error") ||
    text.includes("service unavailable") ||
    text.includes("bad gateway") ||
    text.includes("overloaded") ||
    text.includes("unavailable")
  ) {
    return { kind: "server", retryable: true };
  }

  return { kind: "unknown", retryable: false };
}

export function isRetryableKind(kind: LlmErrorKind): boolean {
  return (
    kind === "rate_limit" ||
    kind === "server" ||
    kind === "timeout" ||
    kind === "network"
  );
}

export function toLlmProviderError(
  error: unknown,
  provider: ProviderId,
  attempt: number,
): LlmProviderError {
  if (error instanceof LlmProviderError) {
    return new LlmProviderError({
      provider,
      kind: error.kind,
      message: error.message,
      status: error.status,
      retryable: error.retryable,
      retryAfterMs: error.retryAfterMs,
      attempt,
      cause: error.cause ?? error,
    });
  }
  const classification = classifyLlmError(error);
  const message = sanitizeError(error);
  return new LlmProviderError({
    provider,
    kind: classification.kind,
    message: message || `${provider} request failed`,
    status: classification.status,
    retryable: classification.retryable,
    retryAfterMs: classification.retryAfterMs,
    attempt,
    cause: error,
  });
}

export function isRequestAborted(error: unknown): boolean {
  return classifyLlmError(error).kind === "aborted";
}
