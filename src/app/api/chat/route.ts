import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getServerRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import { runAgentTurn } from "@/agent";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/security";
import { checkChatSessionRateLimit } from "@/lib/rate-limit";
import { getSessionMobileFromRequest } from "@/lib/auth/session";
import { hasConfiguredLlmProvider } from "@/lib/llm/router";
import { isWorkerRegistrationIntent } from "@/lib/chat-intent";
import {
  flushTracing,
  initTracing,
  startSpan,
} from "@/lib/observability/trace";
import { sanitizeError } from "@/lib/observability/sanitize";

const ChatBodySchema = z.object({
  message: z.string().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().max(2000),
      }),
    )
    .optional(),
  ui_language: z.string().max(20).optional(),
  mode: z.enum(["customer", "worker"]).default("customer"),
}).strict();

export async function POST(req: Request) {
  const startMs = Date.now();
  await initTracing();
  const requestSpan = startSpan("chat.request", {
    "http.method": "POST",
    "http.route": "/api/chat",
  });

  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 30, 60 * 1000);
    if (!rl.allowed) {
      requestSpan.setAttributes({
        "rate_limit.outcome": "blocked",
        "rate_limit.scope": "ip",
      });
      return rateLimitResponse(rl.retryAfterSec);
    }

    const sessionMobile = getSessionMobileFromRequest(req);
    const sessionRl = checkChatSessionRateLimit(sessionMobile, ip);
    if (!sessionRl.allowed) {
      requestSpan.setAttributes({
        "rate_limit.outcome": "blocked",
        "rate_limit.scope": "session",
        "chat.session_authenticated": Boolean(sessionMobile),
      });
      return rateLimitResponse(sessionRl.retryAfterSec);
    }

    const { repo, backend_mode } = await getServerRepo();
    const body = await req.json();
    const parsed = ChatBodySchema.parse(body);

    if (parsed.mode === "customer" && isWorkerRegistrationIntent(parsed.message)) {
      const durationMs = Date.now() - startMs;
      console.info("[chat]", { duration_ms: durationMs, fast_path: "worker_registration_route" });
      requestSpan.setAttributes({
        "chat.fast_path": "worker_registration_route",
        "chat.outcome": "fast_path",
      });
      return NextResponse.json({
        backend_mode,
        reply: "Worker registration: please go to the /worker page (Worker Registration tab) to sign up as a carpenter, plumber, electrician, painter, or labour helper.",
        tool_trace: [],
        ui_cards: [],
        fast_path: "worker_registration_route",
      });
    }

    if (!hasConfiguredLlmProvider()) {
      requestSpan.setAttributes({ "chat.outcome": "no_provider_configured" });
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY is not configured in .env.local. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY to enable live AI chat.",
        },
        { status: 503 },
      );
    }

    const result = await runAgentTurn({
      repo,
      message: parsed.message,
      history: parsed.history?.slice(-16),
      uiLanguage: parsed.ui_language,
      sessionMobile,
      mode: parsed.mode,
      traceParent: requestSpan,
    });

    const durationMs = Date.now() - startMs;
    console.info("[chat]", {
      duration_ms: durationMs,
      mode: parsed.mode,
      tools: result.tool_trace.length,
    });
    requestSpan.setAttributes({
      "agent.mode": parsed.mode,
      "chat.backend_mode": backend_mode,
      "chat.tool_count": result.tool_trace.length,
      "chat.ui_card_count": result.ui_cards.length,
    });

    return NextResponse.json({
      backend_mode,
      reply: result.reply,
      tool_trace: result.tool_trace,
      ui_cards: result.ui_cards,
    });
  } catch (err) {
    const durationMs = Date.now() - startMs;
    console.info("[chat]", { duration_ms: durationMs, error: sanitizeError(err) });
    requestSpan.fail(err);
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: err.issues },
        { status: 400 },
      );
    }
    return getServerRepoConfigError(err);
  } finally {
    requestSpan.setAttributes({ "http.duration_ms": Date.now() - startMs });
    requestSpan.end();
    await flushTracing();
  }
}
