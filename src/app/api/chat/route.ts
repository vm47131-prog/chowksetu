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
import { detectReplyLang } from "@/lib/lang/detect-reply-lang";
import { resolveHubLocation } from "@/lib/hub-normalizer";
import { resolveHubGeo } from "@/lib/schemas";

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
    const hubs = await repo.listHubs();
    const replyLang = detectReplyLang(
      parsed.message,
      parsed.ui_language,
      hubs,
    );

    if (parsed.mode === "customer" && isWorkerRegistrationIntent(parsed.message)) {
      const durationMs = Date.now() - startMs;
      console.info("[chat]", { duration_ms: durationMs, fast_path: "worker_registration_route" });
      requestSpan.setAttributes({
        "chat.fast_path": "worker_registration_route",
        "chat.outcome": "fast_path",
      });
      const reply =
        replyLang === "hi"
          ? "वर्कर के रूप में जुड़ने के लिए /worker पेज (Worker Registration टैब) पर जाएँ।"
          : replyLang === "bho"
            ? "वर्कर बने खातिर /worker पेज (Worker Registration टैब) पर जाईं।"
            : replyLang === "en"
              ? "To register as a worker, go to the /worker page (Worker Registration tab)."
              : "Worker ke roop mein judne ke liye /worker page (Worker Registration tab) par jaayein.";
      return NextResponse.json({
        backend_mode,
        reply,
        tool_trace: [],
        ui_cards: [],
        fast_path: "worker_registration_route",
      });
    }

    const location = resolveHubLocation(parsed.message, hubs);
    if (location.kind === "district") {
      const activeHubIds = new Set(
        (await repo.listAllWorkers())
          .filter((worker) => worker.status === "active")
          .map((worker) => worker.hub_id),
      );
      const activeHubs = location.hubs.filter((hub) =>
        activeHubIds.has(hub.hub_id),
      );
      const reply =
        replyLang === "hi"
          ? `${location.districtName} के सक्रिय चौक चुनें।`
          : replyLang === "bho"
            ? `${location.districtName} के सक्रिय चौक चुनीं।`
            : replyLang === "en"
              ? `Choose an active hub in ${location.districtName}.`
              : `${location.districtName} ke active chowk chunein.`;
      return NextResponse.json({
        backend_mode,
        reply,
        tool_trace: [],
        ui_cards: activeHubs.length
          ? [
              {
                type: "hub_choices",
                query: location.districtName,
                candidates: activeHubs,
              },
            ]
          : [],
      });
    }
    if (location.kind === "fuzzy") {
      const prompt =
        replyLang === "hi"
          ? "क्या आपका मतलब इनमें से किसी चौक से है?"
          : replyLang === "bho"
            ? "का राउर मतलब एह में से कवनो चौक बा?"
            : replyLang === "en"
              ? "Did you mean one of these hubs?"
              : "Kya aapka matlab inmein se kisi chowk se hai?";
      return NextResponse.json({
        backend_mode,
        reply: prompt,
        tool_trace: [],
        ui_cards: [
          {
            type: "hub_choices",
            query: prompt,
            candidates: location.candidates,
          },
        ],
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
      uiLanguage: replyLang,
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
