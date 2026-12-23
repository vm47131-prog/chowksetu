import {
  Model,
  type BaseModelConfig,
  type CountTokensOptions,
  type Message,
  type ModelStreamEvent,
  type StreamOptions,
} from "@strands-agents/sdk";
import { GoogleModel } from "@strands-agents/sdk/models/google";
import { OpenAIModel } from "@strands-agents/sdk/models/openai";
import {
  resolveLlmConfig,
  resolveProviderChain,
  type LlmRouterConfig,
  type ProviderId,
  type ProviderSpec,
} from "./config";
import {
  AllProvidersFailedError,
  NoProvidersConfiguredError,
  ProviderTimeoutError,
  RequestAbortedError,
  isRequestAborted,
  toLlmProviderError,
  type ProviderFailure,
} from "./errors";
import {
  RetryingModel,
  type LlmEventSink,
  type LlmRouterEvent,
} from "./retrying-model";
import { startSpan, type TraceSpan } from "../observability/trace";

export type { LlmRouterConfig, ProviderId, ProviderSpec } from "./config";
export {
  DEFAULT_BACKOFF_BASE_MS,
  DEFAULT_BACKOFF_MAX_MS,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_MAX_RETRIES,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  DEFAULT_TURN_BUDGET_MS,
  hasConfiguredLlmProvider,
  resolveLlmConfig,
  resolveProviderChain,
} from "./config";
export {
  AllProvidersFailedError,
  LlmProviderError,
  NoProvidersConfiguredError,
  ProviderTimeoutError,
  RequestAbortedError,
} from "./errors";
export type { LlmRouterEvent } from "./retrying-model";

export function createProviderModel(spec: ProviderSpec): Model {
  if (spec.kind === "google") {
    return new GoogleModel({
      apiKey: spec.apiKey,
      modelId: spec.modelId,
    });
  }

  return new OpenAIModel({
    api: "chat",
    apiKey: spec.apiKey,
    modelId: spec.modelId,
    clientConfig: {
      baseURL: spec.baseURL,
      ...(spec.headers ? { defaultHeaders: spec.headers } : {}),
    },
  });
}

type FallbackCandidate = {
  provider: ProviderId;
  spec: ProviderSpec;
  model: RetryingModel;
};

function createTraceEventSink(parent?: TraceSpan): LlmEventSink {
  const attemptSpans = new Map<string, TraceSpan>();

  return (event: LlmRouterEvent) => {
    switch (event.type) {
      case "attempt_start": {
        const span = startSpan(
          "llm.attempt",
          {
            "llm.provider": event.provider,
            "llm.model": event.model,
            "llm.attempt": event.attempt,
            "llm.max_attempts": event.maxAttempts,
            "llm.timeout_ms": event.timeoutMs,
          },
          parent,
        );
        attemptSpans.set(event.attemptId, span);
        break;
      }
      case "attempt_success": {
        const span = attemptSpans.get(event.attemptId);
        span?.setAttributes({
          "llm.outcome": "success",
          "llm.duration_ms": event.durationMs,
        });
        span?.end();
        attemptSpans.delete(event.attemptId);
        break;
      }
      case "attempt_failed": {
        const span = attemptSpans.get(event.attemptId);
        span?.setAttributes({
          "llm.outcome": event.willRetry ? "retrying" : "failed",
          "llm.duration_ms": event.durationMs,
          "llm.error_kind": event.errorKind,
          "llm.error_status": event.status ?? 0,
          "llm.retryable": event.retryable,
          "llm.will_retry": event.willRetry,
        });
        span?.addEvent(event.willRetry ? "llm.attempt.retryable" : "llm.attempt.failed", {
          "llm.error_kind": event.errorKind,
        });
        span?.end();
        attemptSpans.delete(event.attemptId);
        break;
      }
      case "retry_scheduled": {
        parent?.addEvent("llm.retry_scheduled", {
          "llm.provider": event.provider,
          "llm.model": event.model,
          "llm.attempt": event.attempt,
          "llm.delay_ms": event.delayMs,
          "llm.error_kind": event.errorKind,
        });
        break;
      }
      case "fallback_switched": {
        const span = startSpan(
          "llm.fallback",
          {
            "llm.fallback.from": event.fromProvider,
            "llm.fallback.to": event.toProvider,
            "llm.fallback.reason": event.reason,
            ...(event.status ? { "llm.fallback.status": event.status } : {}),
          },
          parent,
        );
        parent?.addEvent("llm.fallback_switched", {
          "llm.fallback.from": event.fromProvider,
          "llm.fallback.to": event.toProvider,
          "llm.fallback.reason": event.reason,
        });
        span.end();
        break;
      }
      case "all_providers_failed": {
        parent?.addEvent("llm.all_providers_failed", {
          "llm.providers": event.providers.join(","),
          "llm.failure_count": event.failures.length,
        });
        break;
      }
    }
  };
}

type FallbackModelOptions = {
  deadlineAt: number;
  now?: () => number;
  onEvent?: LlmEventSink;
};

export class FallbackModel extends Model {
  private readonly candidates: readonly FallbackCandidate[];
  private readonly deadlineAt: number;
  private readonly now: () => number;
  private readonly onEvent?: LlmEventSink;

  constructor(candidates: readonly FallbackCandidate[], options: FallbackModelOptions) {
    super();
    if (candidates.length === 0) {
      throw new Error("FallbackModel requires at least one candidate");
    }
    this.candidates = candidates;
    this.deadlineAt = options.deadlineAt;
    this.now = options.now ?? Date.now;
    this.onEvent = options.onEvent;
  }

  updateConfig(modelConfig: BaseModelConfig): void {
    for (const candidate of this.candidates) {
      candidate.model.updateConfig(modelConfig);
    }
  }

  getConfig(): BaseModelConfig {
    return this.candidates[0].model.getConfig();
  }

  countTokens(messages: Message[], options?: CountTokensOptions): Promise<number> {
    return this.candidates[0].model.countTokens(messages, options);
  }

  private emit(event: LlmRouterEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      // Event listeners must never break LLM fallback.
    }
  }

  async *stream(
    messages: Message[],
    options?: StreamOptions,
  ): AsyncIterable<ModelStreamEvent> {
    if (options?.cancelSignal?.aborted) {
      throw new RequestAbortedError();
    }

    const failures: ProviderFailure[] = [];
    let lastError: unknown;

    for (let index = 0; index < this.candidates.length; index++) {
      const candidate = this.candidates[index];
      try {
        const buffered: ModelStreamEvent[] = [];
        for await (const event of candidate.model.stream(messages, options)) {
          buffered.push(event);
        }
        for (const event of buffered) yield event;
        return;
      } catch (rawError) {
        if (options?.cancelSignal?.aborted || isRequestAborted(rawError)) {
          throw rawError;
        }

        const providerError = toLlmProviderError(
          rawError,
          candidate.provider,
          1,
        );
        lastError = providerError;
        failures.push({
          provider: candidate.provider,
          kind: providerError.kind,
          status: providerError.status,
        });

        const nextCandidate = this.candidates[index + 1];
        if (nextCandidate) {
          this.emit({
            type: "fallback_switched",
            fromProvider: candidate.provider,
            toProvider: nextCandidate.provider,
            reason: providerError.kind,
            status: providerError.status,
          });
        }
      }
    }

    const finalFailures =
      failures.length > 0
        ? failures
        : [
            {
              provider: this.candidates[0].provider,
              kind: "timeout" as const,
            },
          ];
    if (!lastError) {
      lastError = toLlmProviderError(
        new ProviderTimeoutError("LLM turn budget exhausted"),
        this.candidates[0].provider,
        1,
      );
    }

    this.emit({
      type: "all_providers_failed",
      providers: finalFailures.map((failure) => failure.provider),
      failures: finalFailures,
    });
    throw new AllProvidersFailedError(finalFailures, lastError);
  }
}

export type BuildAgentModelOptions = {
  env?: NodeJS.ProcessEnv;
  config?: Partial<LlmRouterConfig>;
  modelIdOverride?: string;
  traceParent?: TraceSpan;
  onEvent?: LlmEventSink;
  providerOverrides?: Partial<Record<ProviderId, Model>>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
};

export function buildAgentModel(options: BuildAgentModelOptions = {}): Model {
  const env = options.env ?? process.env;
  const specs = resolveProviderChain(env);
  if (specs.length === 0) {
    throw new NoProvidersConfiguredError();
  }

  if (options.modelIdOverride) {
    const hasGemini = specs.some((spec) => spec.id === "gemini");
    let applied = false;
    for (const spec of specs) {
      if (spec.id === "gemini" || (!hasGemini && !applied)) {
        spec.modelId = options.modelIdOverride;
        applied = true;
      }
    }
  }

  const config: LlmRouterConfig = {
    ...resolveLlmConfig(env),
    ...(options.config ?? {}),
  };
  const now = options.now ?? Date.now;
  const deadlineAt = now() + config.turnBudgetMs;
  const eventSink = options.onEvent ?? createTraceEventSink(options.traceParent);

  const candidates: FallbackCandidate[] = specs.map((spec) => {
    const inner = options.providerOverrides?.[spec.id] ?? createProviderModel(spec);
    const model = new RetryingModel(inner, {
      provider: spec.id,
      modelId: spec.modelId,
      timeoutMs: config.providerTimeoutMs,
      maxRetries: config.maxRetries,
      backoffBaseMs: config.backoffBaseMs,
      backoffMaxMs: config.backoffMaxMs,
      deadlineAt,
      now,
      sleep: options.sleep,
      random: options.random,
      onEvent: eventSink,
    });
    return { provider: spec.id, spec, model };
  });

  return new FallbackModel(candidates, {
    deadlineAt,
    now,
    onEvent: eventSink,
  });
}
