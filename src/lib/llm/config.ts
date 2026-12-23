export type ProviderId = "groq" | "gemini" | "openrouter";

export type ProviderKind = "openai-chat" | "google";

export type ProviderSpec = {
  id: ProviderId;
  label: string;
  kind: ProviderKind;
  apiKeyEnv: keyof NodeJS.ProcessEnv | string;
  apiKey: string;
  modelId: string;
  baseURL?: string;
  headers?: Record<string, string>;
};

export type LlmRouterConfig = {
  providerTimeoutMs: number;
  turnBudgetMs: number;
  maxRetries: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
};

export const DEFAULT_PROVIDER_TIMEOUT_MS = 12_000;
export const DEFAULT_TURN_BUDGET_MS = 42_000;
export const DEFAULT_MAX_RETRIES = 1;
export const DEFAULT_BACKOFF_BASE_MS = 300;
export const DEFAULT_BACKOFF_MAX_MS = 2_000;

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";

function readString(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = readString(env, key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmRouterConfig {
  const providerTimeoutMs = readInteger(
    env,
    "LLM_PROVIDER_TIMEOUT_MS",
    DEFAULT_PROVIDER_TIMEOUT_MS,
    100,
    120_000,
  );
  const configuredBudget = readInteger(
    env,
    "LLM_TURN_BUDGET_MS",
    DEFAULT_TURN_BUDGET_MS,
    100,
    300_000,
  );
  return {
    providerTimeoutMs,
    turnBudgetMs: Math.max(configuredBudget, providerTimeoutMs),
    maxRetries: readInteger(env, "LLM_MAX_RETRIES", DEFAULT_MAX_RETRIES, 0, 5),
    backoffBaseMs: readInteger(env, "LLM_BACKOFF_BASE_MS", DEFAULT_BACKOFF_BASE_MS, 0, 60_000),
    backoffMaxMs: readInteger(env, "LLM_BACKOFF_MAX_MS", DEFAULT_BACKOFF_MAX_MS, 0, 120_000),
  };
}

export function resolveProviderChain(env: NodeJS.ProcessEnv = process.env): ProviderSpec[] {
  const chain: ProviderSpec[] = [];

  const groqKey = readString(env, "GROQ_API_KEY");
  if (groqKey) {
    chain.push({
      id: "groq",
      label: "Groq",
      kind: "openai-chat",
      apiKeyEnv: "GROQ_API_KEY",
      apiKey: groqKey,
      modelId: readString(env, "GROQ_MODEL") ?? DEFAULT_GROQ_MODEL,
      baseURL: readString(env, "GROQ_BASE_URL") ?? GROQ_BASE_URL,
    });
  }

  const geminiKey = readString(env, "GEMINI_API_KEY");
  if (geminiKey) {
    chain.push({
      id: "gemini",
      label: "Gemini",
      kind: "google",
      apiKeyEnv: "GEMINI_API_KEY",
      apiKey: geminiKey,
      modelId: readString(env, "GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL,
    });
  }

  const openRouterKey = readString(env, "OPENROUTER_API_KEY");
  if (openRouterKey) {
    const siteUrl = readString(env, "OPENROUTER_SITE_URL") ?? "https://chowksetu.local";
    const appName = readString(env, "OPENROUTER_APP_NAME") ?? "ChowkSetu";
    chain.push({
      id: "openrouter",
      label: "OpenRouter",
      kind: "openai-chat",
      apiKeyEnv: "OPENROUTER_API_KEY",
      apiKey: openRouterKey,
      modelId: readString(env, "OPENROUTER_MODEL") ?? DEFAULT_OPENROUTER_MODEL,
      baseURL: readString(env, "OPENROUTER_BASE_URL") ?? OPENROUTER_BASE_URL,
      headers: {
        "HTTP-Referer": siteUrl,
        "X-Title": appName,
      },
    });
  }

  return chain;
}

export function hasConfiguredLlmProvider(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveProviderChain(env).length > 0;
}
