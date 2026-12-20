import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getServerRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import { runAgentTurn } from "@/agent";
import { getEnv } from "@/lib/env";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/security";
import { getSessionMobileFromRequest } from "@/lib/auth/session";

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
}).strict();

export async function POST(req: Request) {
  const startMs = Date.now();
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 30, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo, backend_mode } = await getServerRepo();
    const sessionMobile = getSessionMobileFromRequest(req);
    const body = await req.json();
    const parsed = ChatBodySchema.parse(body);

    const messageLower = parsed.message.toLowerCase();
    const registerIntent =
      /\b(register|registration|join|judna|kaam chahiye|kaam dhund|work|मजदूर|कारगिर|मिस्त्री|बढ़ई|प्लंबर|बिजली)\b/i.test(messageLower) &&
      /(carpenter|plumber|electrician|painter|labour|helper|मिस्त्री|कारगिर|बढ़ई|प्लंबर|बिजली मिस्त्री|मजदूर|काम|काम चाहिए|जुड़ना|रजिस्ट्रेशन|बनना)/i.test(messageLower);

    if (registerIntent) {
      const durationMs = Date.now() - startMs;
      console.info("[chat]", { duration_ms: durationMs, fast_path: "worker_registration_route" });
      return NextResponse.json({
        backend_mode,
        reply: "Worker registration: please go to the /worker page (Worker Registration tab) to sign up as a carpenter, plumber, electrician, painter, or labour helper.",
        tool_trace: [],
        ui_cards: [],
        fast_path: "worker_registration_route",
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY is not configured in .env.local. Add it to enable live AI chat.",
        },
        { status: 503 },
      );
    }

    const result = await runAgentTurn({
      repo,
      message: parsed.message,
      history: parsed.history?.slice(-6),
      uiLanguage: parsed.ui_language,
      sessionMobile,
    });

    const durationMs = Date.now() - startMs;
    console.info("[chat]", { duration_ms: durationMs, tools: result.tool_trace.length });

    return NextResponse.json({
      backend_mode,
      reply: result.reply,
      tool_trace: result.tool_trace,
      ui_cards: result.ui_cards,
    });
  } catch (err) {
    const durationMs = Date.now() - startMs;
    console.info("[chat]", { duration_ms: durationMs, error: err instanceof Error ? err.message : String(err) });
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: err.issues },
        { status: 400 },
      );
    }
    return getServerRepoConfigError(err);
  }
}
