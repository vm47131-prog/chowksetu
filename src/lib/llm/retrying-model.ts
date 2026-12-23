import {
  Model,
  type BaseModelConfig,
  type CountTokensOptions,
  type Message,
  type ModelStreamEvent,
  type StreamOptions,
} from "@strands-agents/sdk";
import type { ProviderId } from "./config";
import { computeBackoffDelay, sleep as defaultSleep } from "./backoff";
import {
  LlmProviderError,
  ProviderTimeoutError,
  RequestAbortedError,
  classifyLlmError,
  isRequestAborted,
  isRetryableKind,
  toLlmProviderError,
  type LlmErrorKind,
} from "./errors";

export type LlmRouterEvent =
  | {
      type: "attempt_start";
      attemptId: string;
      provider: ProviderId;
      model: string;
      attempt: number;
      maxAttempts: number;
      timeoutMs: number;
    }
  | {
      type: "attempt_success";
      attemptId: string;
      provider: ProviderId;
      model: string;
      attempt: number;
      durationMs: number;
    }
  | {
      type: "attempt_failed";
      attemptId: string;
      provider: ProviderId;
      model: string;
      attempt: number;
      durationMs: number;
      errorKind: LlmErrorKind;
      status?: number;
      retryable: boolean;
      willRetry: boolean;
    }
  | {
      type: "retry_scheduled";
      provider: ProviderId;
      model: string;
      attempt: number;
      delayMs: number;
      errorKind: LlmErrorKind;
    }
  | {
      type: "fallback_switched";
      fromProvider: ProviderId;
      toProvider: ProviderId;
      reason: LlmErrorKind;
      status?: number;
    }
  | {
      type: "all_providers_failed";
      providers: ProviderId[];
      failures: Array<{ provider: ProviderId; kind: LlmErrorKind; status?: number }>;
    };

export type LlmEventSink = (event: LlmRouterEvent) => void;

export type RetryingModelOptions = {
  provider: ProviderId;
  modelId: string;
  timeoutMs: number;
  maxRetries: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  deadlineAt: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  onEvent?: LlmEventSink;
};

const MIN_ATTEMPT_BUDGET_MS = 100;

type AttemptResult = {
  events: ModelStreamEvent[];
  timedOut: boolean;
  aborted: boolean;
};

async function runSingleAttempt(
  inner: Model,
  messages: Message[],
  options: StreamOptions | undefined,
  timeoutMs: number,
  outerSignal: AbortSignal | undefined,
): Promise<ModelStreamEvent[]> {
  if (outerSignal?.aborted) {
    throw new RequestAbortedError();
  }

  const controller = new AbortController();
  let timedOut = false;
  let aborted = false;
  let rejectControl: (error: Error) => void = () => {};
  const controlPromise = new Promise<never>((_resolve, reject) => {
    rejectControl = reject;
  });
  // Prevent an unhandled rejection when the winning stream finishes before control rejects.
  controlPromise.catch(() => {});

  const onOuterAbort = () => {
    aborted = true;
    controller.abort(outerSignal?.reason);
    rejectControl(new RequestAbortedError());
  };
  outerSignal?.addEventListener("abort", onOuterAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    rejectControl(new ProviderTimeoutError(`LLM provider timed out after ${timeoutMs}ms`));
  }, Math.max(1, timeoutMs));

  let iterator: AsyncIterator<ModelStreamEvent> | undefined;
  try {
    const attemptOptions: StreamOptions = {
      ...(options ?? {}),
      cancelSignal: controller.signal,
    };
    const iterable = inner.stream(messages, attemptOptions);
    iterator = iterable[Symbol.asyncIterator]();
    const buffered: ModelStreamEvent[] = [];

    while (true) {
      const nextPromise = iterator.next();
      // If control rejects first, this promise may later reject; swallow it.
      Promise.resolve(nextPromise).catch(() => {});
      const next = await Promise.race([nextPromise, controlPromise]);
      if (next.done) break;
      buffered.push(next.value);
    }
    return buffered;
  } catch (error) {
    if (iterator && typeof iterator.return === "function") {
      try {
        Promise.resolve(iterator.return()).catch(() => {});
      } catch {
        // ignore iterator cleanup failures
      }
    }
    if (timedOut) {
      throw new ProviderTimeoutError(`LLM provider timed out after ${timeoutMs}ms`);
    }
    if (aborted) {
      throw new RequestAbortedError();
    }
    throw error;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

export class RetryingModel extends Model {
  private readonly inner: Model;
  private readonly options: RetryingModelOptions;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly random: () => number;
  private attemptCounter = 0;

  constructor(inner: Model, options: RetryingModelOptions) {
    super();
    this.inner = inner;
    this.options = options;
    this.now = options.now ?? Date.now;
    this.sleepFn = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
  }

  updateConfig(modelConfig: BaseModelConfig): void {
    this.inner.updateConfig(modelConfig);
  }

  getConfig(): BaseModelConfig {
    return this.inner.getConfig();
  }

  countTokens(messages: Message[], options?: CountTokensOptions): Promise<number> {
    return this.inner.countTokens(messages, options);
  }

  private emit(event: LlmRouterEvent): void {
    try {
      this.options.onEvent?.(event);
    } catch {
      // Event listeners must never break LLM fallback.
    }
  }

  async *stream(
    messages: Message[],
    options?: StreamOptions,
  ): AsyncIterable<ModelStreamEvent> {
    const outerSignal = options?.cancelSignal;
    const maxAttempts = Math.max(1, this.options.maxRetries + 1);
    let lastError: LlmProviderError | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (outerSignal?.aborted) {
        throw toLlmProviderError(new RequestAbortedError(), this.options.provider, attempt);
      }

      const remainingBudget = this.options.deadlineAt - this.now();
      if (remainingBudget <= 0) {
        const timeoutError = toLlmProviderError(
          new ProviderTimeoutError("LLM turn budget exhausted"),
          this.options.provider,
          attempt,
        );
        this.emit({
          type: "attempt_failed",
          attemptId: `${this.options.provider}-${++this.attemptCounter}`,
          provider: this.options.provider,
          model: this.options.modelId,
          attempt,
          durationMs: 0,
          errorKind: timeoutError.kind,
          status: timeoutError.status,
          retryable: false,
          willRetry: false,
        });
        throw timeoutError;
      }

      const attemptTimeoutMs = Math.min(this.options.timeoutMs, remainingBudget);
      const attemptId = `${this.options.provider}-${++this.attemptCounter}`;
      const startedAt = this.now();

      this.emit({
        type: "attempt_start",
        attemptId,
        provider: this.options.provider,
        model: this.options.modelId,
        attempt,
        maxAttempts,
        timeoutMs: attemptTimeoutMs,
      });

      try {
        const events = await runSingleAttempt(
          this.inner,
          messages,
          options,
          attemptTimeoutMs,
          outerSignal,
        );
        const durationMs = Math.max(0, this.now() - startedAt);
        this.emit({
          type: "attempt_success",
          attemptId,
          provider: this.options.provider,
          model: this.options.modelId,
          attempt,
          durationMs,
        });
        for (const event of events) yield event;
        return;
      } catch (rawError) {
        const durationMs = Math.max(0, this.now() - startedAt);
        const providerError = toLlmProviderError(rawError, this.options.provider, attempt);
        lastError = providerError;

        const classification = classifyLlmError(providerError);
        const retryable = classification.retryable && isRetryableKind(classification.kind);
        let canRetry = attempt < maxAttempts && retryable;

        let delayMs = 0;
        if (canRetry) {
          const backoff = computeBackoffDelay(
            attempt,
            this.options.backoffBaseMs,
            this.options.backoffMaxMs,
            this.random,
          );
          const retryAfter = classification.retryAfterMs ?? 0;
          delayMs = Math.max(backoff, retryAfter);
          const remainingAfterFailure = this.options.deadlineAt - this.now();
          if (delayMs + MIN_ATTEMPT_BUDGET_MS >= remainingAfterFailure) {
            canRetry = false;
          }
        }

        this.emit({
          type: "attempt_failed",
          attemptId,
          provider: this.options.provider,
          model: this.options.modelId,
          attempt,
          durationMs,
          errorKind: providerError.kind,
          status: providerError.status,
          retryable,
          willRetry: canRetry,
        });

        if (!canRetry) {
          throw providerError;
        }

        this.emit({
          type: "retry_scheduled",
          provider: this.options.provider,
          model: this.options.modelId,
          attempt,
          delayMs,
          errorKind: providerError.kind,
        });

        try {
          await this.sleepFn(delayMs, outerSignal);
        } catch (sleepError) {
          if (isRequestAborted(sleepError)) {
            throw toLlmProviderError(new RequestAbortedError(), this.options.provider, attempt);
          }
          throw toLlmProviderError(sleepError, this.options.provider, attempt);
        }
      }
    }

    throw (
      lastError ??
      toLlmProviderError(
        new ProviderTimeoutError("LLM provider exhausted attempts"),
        this.options.provider,
        maxAttempts,
      )
    );
  }
}
