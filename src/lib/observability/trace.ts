import { sanitizeAttributes, sanitizeError } from "./sanitize";

export type TraceAttributes = Record<string, unknown>;

export interface TraceSpan {
  readonly name: string;
  setAttributes(attributes: TraceAttributes): void;
  addEvent(name: string, attributes?: TraceAttributes): void;
  fail(error: unknown, attributes?: TraceAttributes): void;
  end(): void;
  /** Internal parent-context handle consumed by startSpan(). */
  getContext(): unknown;
}

type AnyRecord = Record<string, any>;

type GlobalTraceState = {
  initPromise: Promise<void> | null;
  tracer: AnyRecord | null;
  provider: AnyRecord | null;
  otel: AnyRecord | null;
};

const TRACE_STATE_KEY = "__chowksetu_trace_state";

function getState(): GlobalTraceState {
  const globalStore = globalThis as unknown as Record<string, unknown>;
  if (!globalStore[TRACE_STATE_KEY]) {
    globalStore[TRACE_STATE_KEY] = {
      initPromise: null,
      tracer: null,
      provider: null,
      otel: null,
    } satisfies GlobalTraceState;
  }
  return globalStore[TRACE_STATE_KEY] as GlobalTraceState;
}

function parseSwitch(value: string | undefined): boolean {
  if (!value) return false;
  return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
}

export function isTracingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!parseSwitch(env.TRACEAI_ENABLED)) return false;
  const apiKey = env.FI_API_KEY?.trim();
  const secretKey = env.FI_SECRET_KEY?.trim();
  return Boolean(apiKey && secretKey);
}

class NoopTraceSpan implements TraceSpan {
  constructor(public readonly name: string) {}

  setAttributes(_attributes: TraceAttributes): void {}
  addEvent(_name: string, _attributes?: TraceAttributes): void {}
  fail(_error: unknown, _attributes?: TraceAttributes): void {}
  end(): void {}
  getContext(): unknown {
    return undefined;
  }
}

class ActiveTraceSpan implements TraceSpan {
  private ended = false;
  private readonly context: unknown;

  constructor(
    public readonly name: string,
    private readonly rawSpan: AnyRecord,
    private readonly otel: AnyRecord,
    parentContext: unknown,
  ) {
    this.context = this.otel.trace.setSpan(parentContext, rawSpan);
  }

  setAttributes(attributes: TraceAttributes): void {
    if (this.ended) return;
    try {
      this.rawSpan.setAttributes(sanitizeAttributes(attributes));
    } catch {
      // Tracing must never break application code.
    }
  }

  addEvent(name: string, attributes?: TraceAttributes): void {
    if (this.ended) return;
    try {
      this.rawSpan.addEvent(
        name,
        attributes ? sanitizeAttributes(attributes) : undefined,
      );
    } catch {
      // Ignore tracing failures.
    }
  }

  fail(error: unknown, attributes?: TraceAttributes): void {
    if (this.ended) return;
    try {
      this.rawSpan.setAttributes(
        sanitizeAttributes({
          ...(attributes ?? {}),
          "error.type": error instanceof Error ? error.name : "Error",
          "error.message": sanitizeError(error),
        }),
      );
      const statusCode = this.otel.SpanStatusCode?.ERROR;
      if (typeof statusCode === "number") {
        this.rawSpan.setStatus({
          code: statusCode,
          message: sanitizeError(error),
        });
      }
    } catch {
      // Ignore tracing failures.
    }
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    try {
      this.rawSpan.end();
    } catch {
      // Ignore tracing failures.
    }
  }

  getContext(): unknown {
    return this.context;
  }
}

export async function initTracing(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!isTracingEnabled(env)) return;
  const state = getState();
  if (state.initPromise) return state.initPromise;

  state.initPromise = (async () => {
    try {
      const fiCore = (await import("@traceai/fi-core")) as AnyRecord;
      const otel = (await import("@opentelemetry/api")) as AnyRecord;
      const projectName =
        env.TRACEAI_PROJECT_NAME?.trim() ||
        env.FI_PROJECT_NAME?.trim() ||
        "chowksetu-winter";
      const endpoint = env.TRACEAI_ENDPOINT?.trim() || undefined;
      const moduleWithRegister = (fiCore.default ?? fiCore) as AnyRecord;
      const register = moduleWithRegister.register as
        | ((options: AnyRecord) => AnyRecord)
        | undefined;
      if (typeof register !== "function") {
        throw new Error("TraceAI register() is unavailable");
      }
      const provider = register({
        projectName,
        projectType: moduleWithRegister.ProjectType?.OBSERVE,
        batch: true,
        ...(endpoint ? { endpoint } : {}),
        traceConfig: {
          hideInputs: true,
          hideOutputs: true,
          hideInputMessages: true,
          hideOutputMessages: true,
          piiRedaction: true,
          hideErrorDetails: true,
        },
      });
      state.provider = provider;
      state.tracer = provider.getTracer("chowksetu-winter");
      state.otel = otel;
    } catch {
      // Missing config, package or collector must degrade to no-op tracing.
      state.tracer = null;
      state.provider = null;
      state.otel = null;
    }
  })();

  return state.initPromise;
}

export function startSpan(
  name: string,
  attributes: TraceAttributes = {},
  parent?: TraceSpan,
): TraceSpan {
  const state = getState();
  if (!state.tracer || !state.otel) {
    return new NoopTraceSpan(name);
  }
  try {
    const parentContext =
      parent?.getContext() ?? state.otel.context.active();
    const span = state.tracer.startSpan(
      name,
      { attributes: sanitizeAttributes(attributes) },
      parentContext,
    );
    return new ActiveTraceSpan(name, span, state.otel, parentContext);
  } catch {
    return new NoopTraceSpan(name);
  }
}

export async function flushTracing(timeoutMs = 1000): Promise<void> {
  const state = getState();
  if (!state.provider || typeof state.provider.forceFlush !== "function") return;
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.resolve(state.provider.forceFlush()).catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
  } catch {
    // Flush failures must never affect requests.
  }
}
