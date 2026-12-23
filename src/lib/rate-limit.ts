import { checkRateLimit, type RateLimitResult } from "./security";

export const DEFAULT_CHAT_SESSION_RATE_LIMIT_PER_MIN = 10;
export const CHAT_RATE_LIMIT_WINDOW_MS = 60_000;

export function getChatSessionRateLimit(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.CHAT_SESSION_RATE_LIMIT_PER_MIN;
  if (!raw) return DEFAULT_CHAT_SESSION_RATE_LIMIT_PER_MIN;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CHAT_SESSION_RATE_LIMIT_PER_MIN;
  }
  return Math.floor(parsed);
}

export function getChatRateLimitKey(sessionMobile: string | null, ip: string): string {
  return sessionMobile ? `chat:session:${sessionMobile}` : `chat:anonymous:${ip}`;
}

export function checkChatSessionRateLimit(
  sessionMobile: string | null,
  ip: string,
  options: { limit?: number; windowMs?: number } = {},
): RateLimitResult {
  const limit = options.limit ?? getChatSessionRateLimit();
  const windowMs = options.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
  return checkRateLimit(getChatRateLimitKey(sessionMobile, ip), limit, windowMs);
}
