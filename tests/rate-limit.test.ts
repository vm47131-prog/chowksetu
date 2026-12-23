import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (_data: unknown, _init?: { status?: number }) => ({
      status: _init?.status ?? 200,
      json: async () => _data,
      headers: new Headers(),
    }),
  },
}));

import {
  CHAT_RATE_LIMIT_WINDOW_MS,
  DEFAULT_CHAT_SESSION_RATE_LIMIT_PER_MIN,
  checkChatSessionRateLimit,
  getChatRateLimitKey,
  getChatSessionRateLimit,
} from "@/lib/rate-limit";
import { POST as postChat } from "@/app/api/chat/route";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";

describe("chat session rate limit helpers", () => {
  it("defaults to 10 requests per minute and honors env overrides", () => {
    expect(DEFAULT_CHAT_SESSION_RATE_LIMIT_PER_MIN).toBe(10);
    expect(CHAT_RATE_LIMIT_WINDOW_MS).toBe(60_000);
    expect(getChatSessionRateLimit({} as NodeJS.ProcessEnv)).toBe(10);

    const previous = process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN;
    try {
      process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN = "3";
      expect(getChatSessionRateLimit()).toBe(3);
      process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN = "not-a-number";
      expect(getChatSessionRateLimit()).toBe(10);
      process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN = "0";
      expect(getChatSessionRateLimit()).toBe(10);
    } finally {
      if (previous === undefined) delete process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN;
      else process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN = previous;
    }
  });

  it("uses a session key when authenticated and an anonymous IP key otherwise", () => {
    expect(getChatRateLimitKey("9000000001", "1.2.3.4")).toBe(
      "chat:session:9000000001",
    );
    expect(getChatRateLimitKey(null, "1.2.3.4")).toBe(
      "chat:anonymous:1.2.3.4",
    );
  });

  it("blocks the 11th request for a session within the window", () => {
    const mobile = `91${String(Date.now()).slice(-8)}`;
    const ip = `10.0.0.${Math.floor(Math.random() * 200) + 1}`;
    for (let i = 0; i < 10; i++) {
      expect(checkChatSessionRateLimit(mobile, ip).allowed).toBe(true);
    }
    const blocked = checkChatSessionRateLimit(mobile, ip);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it("tracks separate buckets per session and shares anonymous bucket by IP", () => {
    const ip = `10.1.0.${Math.floor(Math.random() * 200) + 1}`;
    const mobileA = `92${String(Date.now()).slice(-8)}`;
    const mobileB = `93${String(Date.now()).slice(-8)}`;

    for (let i = 0; i < 10; i++) {
      expect(checkChatSessionRateLimit(mobileA, ip).allowed).toBe(true);
    }
    expect(checkChatSessionRateLimit(mobileA, ip).allowed).toBe(false);
    expect(checkChatSessionRateLimit(mobileB, ip).allowed).toBe(true);

    const anonIp = `10.2.0.${Math.floor(Math.random() * 200) + 1}`;
    for (let i = 0; i < 10; i++) {
      expect(checkChatSessionRateLimit(null, anonIp).allowed).toBe(true);
    }
    expect(checkChatSessionRateLimit(null, anonIp).allowed).toBe(false);
  });
});

describe("POST /api/chat session rate limiting", () => {
  const originalEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    CHAT_SESSION_RATE_LIMIT_PER_MIN: process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN,
    CHOWKSETU_BACKEND: process.env.CHOWKSETU_BACKEND,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("returns 429 on the 11th authenticated request within a minute", async () => {
    process.env.CHOWKSETU_BACKEND = "memory";
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN;

    const mobile = "9000000001";
    const token = createSessionToken(mobile);
    const ip = `10.9.9.${Math.floor(Math.random() * 200) + 1}`;

    const makeRequest = () =>
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
          "x-forwarded-for": ip,
        },
        body: JSON.stringify({ message: "Kankarbagh mein electrician chahiye" }),
      });

    for (let i = 0; i < 10; i++) {
      const res = await postChat(makeRequest());
      expect(res.status).not.toBe(429);
    }

    const blocked = await postChat(makeRequest());
    expect(blocked.status).toBe(429);
    const body = await blocked.json();
    expect(body.error).toBe("rate_limited");
    expect(body.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it("does not count a blocked provider-less 503 against the IP bucket differently", async () => {
    process.env.CHOWKSETU_BACKEND = "memory";
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.CHAT_SESSION_RATE_LIMIT_PER_MIN;

    const ip = `10.10.10.${Math.floor(Math.random() * 200) + 1}`;
    const res = await postChat(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": ip,
        },
        body: JSON.stringify({ message: "electrician chahiye" }),
      }),
    );
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toContain("GEMINI_API_KEY");
  });
});
