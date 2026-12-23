import { describe, it, expect, vi } from "vitest";
import {
  Model,
  type BaseModelConfig,
  type Message,
  type ModelStreamEvent,
  type StreamOptions,
} from "@strands-agents/sdk";
import {
  AllProvidersFailedError,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  DEFAULT_TURN_BUDGET_MS,
  NoProvidersConfiguredError,
  ProviderTimeoutError,
  RequestAbortedError,
  buildAgentModel,
  hasConfiguredLlmProvider,
  resolveLlmConfig,
  resolveProviderChain,
  type LlmRouterEvent,
} from "@/lib/llm/router";
import { RetryingModel } from "@/lib/llm/retrying-model";
import { computeBackoffDelay } from "@/lib/llm/backoff";

const textEvent = (text: string): ModelStreamEvent =>
  ({
    type: "modelContentBlockDeltaEvent",
    delta: { type: "textDelta", text },
  }) as ModelStreamEvent;

const startEvent = {
  type: "modelMessageStartEvent",
  role: "assistant",
} as ModelStreamEvent;

const stopEvent = {
  type: "modelMessageStopEvent",
  stopReason: "endTurn",
} as ModelStreamEvent;

async function* streamOf(...events: ModelStreamEvent[]): AsyncIterable<ModelStreamEvent> {
  for (const event of events) yield event;
}

async function* failingStream(
  error: unknown,
  eventsBefore: ModelStreamEvent[] = [],
): AsyncIterable<ModelStreamEvent> {
  for (const event of eventsBefore) yield event;
  throw error;
}

type ScriptStep = (options: StreamOptions | undefined) => AsyncIterable<ModelStreamEvent>;

class ScriptedModel extends Model {
  readonly calls: Array<{ options?: StreamOptions }> = [];
  private readonly steps: ScriptStep[];

  constructor(steps: ScriptStep[]) {
    super();
    this.steps = steps;
  }

  updateConfig(_modelConfig: BaseModelConfig): void {}

  getConfig(): BaseModelConfig {
    return { modelId: "scripted" };
  }

  stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    void messages;
    const callIndex = this.calls.length;
    this.calls.push({ options });
    const step = this.steps[Math.min(callIndex, this.steps.length - 1)];
    return step(options);
  }
}

async function collect(model: Model, options?: StreamOptions): Promise<ModelStreamEvent[]> {
  const events: ModelStreamEvent[] = [];
  for await (const event of model.stream([], options)) {
    events.push(event);
  }
  return events;
}

function textFrom(events: ModelStreamEvent[]): string {
  return events
    .map((event) => {
      if (
        event.type === "modelContentBlockDeltaEvent" &&
        event.delta.type === "textDelta"
      ) {
        return event.delta.text;
      }
      return "";
    })
    .join("");
}

function contextError(status: number, message = `HTTP ${status}`): Error & {
  status: number;
  headers: Record<string, string>;
} {
  const error = new Error(message) as Error & {
    status: number;
    headers: Record<string, string>;
  };
  error.status = status;
  error.headers = {};
  return error;
}

const successModel = (text: string) =>
  new ScriptedModel([() => streamOf(startEvent, textEvent(text), stopEvent)]);

describe("LLM provider configuration", () => {
  it("resolves Groq -> Gemini -> OpenRouter in priority order and skips missing keys", () => {
    const chain = resolveProviderChain({
      GROQ_API_KEY: "gsk_test",
      GEMINI_API_KEY: "AIza_test",
      OPENROUTER_API_KEY: "sk-or-test",
    } as NodeJS.ProcessEnv);

    expect(chain.map((spec) => spec.id)).toEqual(["groq", "gemini", "openrouter"]);
    expect(chain.map((spec) => spec.modelId)).toEqual([
      DEFAULT_GROQ_MODEL,
      DEFAULT_GEMINI_MODEL,
      DEFAULT_OPENROUTER_MODEL,
    ]);
    expect(chain[0].baseURL).toBe("https://api.groq.com/openai/v1");
    expect(chain[2].baseURL).toBe("https://openrouter.ai/api/v1");
    expect(chain[2].headers?.["HTTP-Referer"]).toBeTruthy();
    expect(chain[2].headers?.["X-Title"]).toBe("ChowkSetu");

    const onlyOpenRouter = resolveProviderChain({
      GROQ_API_KEY: "   ",
      OPENROUTER_API_KEY: "sk-or-test",
    } as NodeJS.ProcessEnv);
    expect(onlyOpenRouter.map((spec) => spec.id)).toEqual(["openrouter"]);
    expect(hasConfiguredLlmProvider({} as NodeJS.ProcessEnv)).toBe(false);
    expect(hasConfiguredLlmProvider({ GROQ_API_KEY: "x" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("uses the 12s per-provider timeout and 42s total turn budget defaults", () => {
    const config = resolveLlmConfig({} as NodeJS.ProcessEnv);
    expect(config.providerTimeoutMs).toBe(DEFAULT_PROVIDER_TIMEOUT_MS);
    expect(config.turnBudgetMs).toBe(DEFAULT_TURN_BUDGET_MS);
    expect(config.providerTimeoutMs).toBe(12_000);
    expect(config.turnBudgetMs).toBe(42_000);
    expect(config.maxRetries).toBe(1);
  });

  it("throws a backward-compatible error mentioning GEMINI_API_KEY when no provider is configured", () => {
    expect(() =>
      buildAgentModel({ env: {} as NodeJS.ProcessEnv }),
    ).toThrowError(NoProvidersConfiguredError);
    expect(() => buildAgentModel({ env: {} as NodeJS.ProcessEnv })).toThrow(
      /GEMINI_API_KEY/,
    );
  });
});

describe("RetryingModel retry and timeout behavior", () => {
  it("computes exponential backoff with capped jitter", () => {
    expect(computeBackoffDelay(1, 300, 2000, () => 0)).toBe(300);
    expect(computeBackoffDelay(2, 300, 2000, () => 0)).toBe(600);
    expect(computeBackoffDelay(5, 300, 2000, () => 0)).toBe(2000);
    expect(computeBackoffDelay(1, 300, 2000, () => 1)).toBe(375);
  });

  it("retries 429 responses with Retry-After and succeeds on a later attempt", async () => {
    const sleeps: number[] = [];
    const events: LlmRouterEvent[] = [];
    const inner = new ScriptedModel([
      () => failingStream({ status: 429, headers: { "retry-after": "0.5" } }),
      () => failingStream(contextError(503, "service unavailable")),
      () => streamOf(startEvent, textEvent("namaste"), stopEvent),
    ]);

    const model = new RetryingModel(inner, {
      provider: "groq",
      modelId: "llama-test",
      timeoutMs: 1000,
      maxRetries: 2,
      backoffBaseMs: 100,
      backoffMaxMs: 200,
      deadlineAt: 60_000,
      now: () => 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
      onEvent: (event) => events.push(event),
    });

    const out = await collect(model);
    expect(textFrom(out)).toBe("namaste");
    expect(inner.calls).toHaveLength(3);
    expect(sleeps[0]).toBe(500);
    expect(sleeps[1]).toBe(200);
    expect(events.filter((event) => event.type === "retry_scheduled")).toHaveLength(2);
    expect(events.filter((event) => event.type === "attempt_success")).toHaveLength(1);
  });

  it("does not retry non-retryable auth failures", async () => {
    const sleep = vi.fn(async () => {});
    const inner = new ScriptedModel([
      () => failingStream(contextError(401, "invalid api key")),
      () => streamOf(startEvent, textEvent("never"), stopEvent),
    ]);
    const model = new RetryingModel(inner, {
      provider: "gemini",
      modelId: "gemini-test",
      timeoutMs: 1000,
      maxRetries: 3,
      backoffBaseMs: 10,
      backoffMaxMs: 20,
      deadlineAt: 60_000,
      now: () => 0,
      sleep,
      onEvent: () => {},
    });

    await expect(collect(model)).rejects.toMatchObject({
      name: "LlmProviderError",
      kind: "auth",
      status: 401,
      retryable: false,
    });
    expect(inner.calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("times out a hanging provider, aborts it, and classifies the failure as timeout", async () => {
    const inner = new ScriptedModel([
      (options) =>
        (async function* () {
          await new Promise<void>((_resolve, reject) => {
            const signal = options?.cancelSignal;
            if (signal?.aborted) {
              reject(new Error("aborted"));
              return;
            }
            signal?.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            });
          });
          yield textEvent("too late");
        })(),
    ]);

    const model = new RetryingModel(inner, {
      provider: "groq",
      modelId: "slow-model",
      timeoutMs: 25,
      maxRetries: 0,
      backoffBaseMs: 10,
      backoffMaxMs: 20,
      deadlineAt: 60_000,
      now: () => 0,
      onEvent: () => {},
    });

    await expect(collect(model)).rejects.toMatchObject({
      kind: "timeout",
      retryable: true,
    });
    expect(inner.calls[0]?.options?.cancelSignal?.aborted).toBe(true);
  });

  it("rejects promptly when the outer request is aborted", async () => {
    const inner = new ScriptedModel([
      () => streamOf(startEvent, textEvent("never"), stopEvent),
    ]);
    const model = new RetryingModel(inner, {
      provider: "openrouter",
      modelId: "model",
      timeoutMs: 1000,
      maxRetries: 1,
      backoffBaseMs: 10,
      backoffMaxMs: 20,
      deadlineAt: 60_000,
      onEvent: () => {},
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      collect(model, { cancelSignal: controller.signal }),
    ).rejects.toMatchObject({ kind: "aborted" });
    expect(inner.calls).toHaveLength(0);
  });
});

describe("FallbackModel chain behavior", () => {
  const baseConfig = {
    providerTimeoutMs: 1000,
    turnBudgetMs: 5000,
    maxRetries: 0,
    backoffBaseMs: 10,
    backoffMaxMs: 20,
  };

  it("falls back Groq -> Gemini -> OpenRouter and only streams the successful provider", async () => {
    const events: LlmRouterEvent[] = [];
    const groq = new ScriptedModel([
      () => failingStream(contextError(503, "overloaded"), [textEvent("partial-groq")]),
    ]);
    const gemini = new ScriptedModel([
      () => failingStream(contextError(429, "too many requests"), [textEvent("partial-gemini")]),
    ]);
    const openrouter = successModel("openrouter reply");

    const model = buildAgentModel({
      env: {
        GROQ_API_KEY: "gsk_test",
        GEMINI_API_KEY: "AIza_test",
        OPENROUTER_API_KEY: "sk-or-test",
      } as NodeJS.ProcessEnv,
      config: baseConfig,
      providerOverrides: { groq, gemini, openrouter },
      sleep: async () => {},
      onEvent: (event) => events.push(event),
    });

    const out = await collect(model);
    expect(textFrom(out)).toBe("openrouter reply");
    expect(textFrom(out)).not.toContain("partial");
    expect(groq.calls).toHaveLength(1);
    expect(gemini.calls).toHaveLength(1);
    expect(openrouter.calls).toHaveLength(1);

    const fallbacks = events.filter((event) => event.type === "fallback_switched");
    expect(fallbacks).toEqual([
      {
        type: "fallback_switched",
        fromProvider: "groq",
        toProvider: "gemini",
        reason: "server",
        status: 503,
      },
      {
        type: "fallback_switched",
        fromProvider: "gemini",
        toProvider: "openrouter",
        reason: "rate_limit",
        status: 429,
      },
    ]);
    expect(events.some((event) => event.type === "all_providers_failed")).toBe(false);
  });

  it("throws AllProvidersFailedError with every provider failure after exhausting the chain", async () => {
    const events: LlmRouterEvent[] = [];
    const groq = new ScriptedModel([() => failingStream(contextError(500))]);
    const gemini = new ScriptedModel([() => failingStream(contextError(401, "bad key"))]);
    const openrouter = new ScriptedModel([() => failingStream(contextError(429))]);

    const model = buildAgentModel({
      env: {
        GROQ_API_KEY: "gsk_test",
        GEMINI_API_KEY: "AIza_test",
        OPENROUTER_API_KEY: "sk-or-test",
      } as NodeJS.ProcessEnv,
      config: baseConfig,
      providerOverrides: { groq, gemini, openrouter },
      onEvent: (event) => events.push(event),
    });

    let caught: unknown;
    try {
      await collect(model);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AllProvidersFailedError);
    const failure = caught as AllProvidersFailedError;
    expect(failure.failures.map((item) => item.provider)).toEqual([
      "groq",
      "gemini",
      "openrouter",
    ]);
    expect(failure.message).not.toContain("AIza_test");
    expect(failure.message).not.toContain("sk-or-test");
    expect(events.some((event) => event.type === "all_providers_failed")).toBe(true);
  });

  it("skips remaining attempts when the total turn budget is exhausted", async () => {
    let now = 0;
    const groq = successModel("never");
    const gemini = successModel("never");

    const model = buildAgentModel({
      env: {
        GROQ_API_KEY: "gsk_test",
        GEMINI_API_KEY: "AIza_test",
      } as NodeJS.ProcessEnv,
      config: { ...baseConfig, providerTimeoutMs: 100, turnBudgetMs: 100 },
      providerOverrides: { groq, gemini },
      now: () => now,
    });

    now = 500;
    let caught: unknown;
    try {
      await collect(model);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AllProvidersFailedError);
    expect((caught as AllProvidersFailedError).failures.map((item) => item.kind)).toEqual([
      "timeout",
      "timeout",
    ]);
    expect(groq.calls).toHaveLength(0);
    expect(gemini.calls).toHaveLength(0);
  });

  it("does not mask caller aborts as provider failures", async () => {
    const groq = successModel("never");
    const model = buildAgentModel({
      env: { GROQ_API_KEY: "gsk_test" } as NodeJS.ProcessEnv,
      config: baseConfig,
      providerOverrides: { groq },
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      collect(model, { cancelSignal: controller.signal }),
    ).rejects.toBeInstanceOf(RequestAbortedError);
    expect(groq.calls).toHaveLength(0);
  });

  it("wraps provider timeouts in AllProvidersFailedError when all providers time out", async () => {
    const hanging: ScriptStep = (options) => {
      return (async function* () {
        await new Promise<void>((_resolve, reject) => {
          const signal = options?.cancelSignal;
          if (signal?.aborted) return reject(new Error("aborted"));
          signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
        yield textEvent("late");
      })();
    };
    const groq = new ScriptedModel([hanging]);
    const gemini = new ScriptedModel([hanging]);

    const model = buildAgentModel({
      env: {
        GROQ_API_KEY: "gsk_test",
        GEMINI_API_KEY: "AIza_test",
      } as NodeJS.ProcessEnv,
      config: { ...baseConfig, providerTimeoutMs: 100, turnBudgetMs: 1000 },
      providerOverrides: { groq, gemini },
    });

    let caught: unknown;
    try {
      await collect(model);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AllProvidersFailedError);
    const failure = caught as AllProvidersFailedError;
    expect(failure.failures).toEqual([
      { provider: "groq", kind: "timeout", status: undefined },
      { provider: "gemini", kind: "timeout", status: undefined },
    ]);
    expect(failure.cause ?? failure.lastError).toBeDefined();
  });

  it("classifies raw timeout errors as retryable timeout", async () => {
    const inner = new ScriptedModel([
      () => failingStream(new ProviderTimeoutError("slow")),
      () => streamOf(startEvent, textEvent("recovered"), stopEvent),
    ]);
    const model = new RetryingModel(inner, {
      provider: "groq",
      modelId: "model",
      timeoutMs: 1000,
      maxRetries: 1,
      backoffBaseMs: 0,
      backoffMaxMs: 0,
      deadlineAt: 60_000,
      now: () => 0,
      sleep: async () => {},
      onEvent: () => {},
    });
    expect(textFrom(await collect(model))).toBe("recovered");
    expect(inner.calls).toHaveLength(2);
  });
});
