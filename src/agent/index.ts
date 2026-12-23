import { Agent, type MessageData } from "@strands-agents/sdk";
import {
  createAgentTools,
  type AgentMode,
  type AgentToolDeps,
  type AgentTurnCollector,
  type ToolTraceItem,
  type AgentUiCard,
} from "./tools";
import { buildSystemPrompt } from "./instructions";
import { DEFAULT_DISTRICT_ID, DEFAULT_STATE_CODE } from "../lib/schemas";
import { getNowIST } from "../lib/booking-service";
import type { ChowkSetuRepository } from "../lib/repo/types";
import { AllProvidersFailedError, buildAgentModel } from "../lib/llm/router";
import { sanitizeString } from "../lib/observability/sanitize";
import {
  flushTracing,
  initTracing,
  startSpan,
  type TraceSpan,
} from "../lib/observability/trace";

export type ChatHistoryItem = {
  role: "user" | "assistant";
  text: string;
};

export type AgentRunner = (config: {
  message: string;
  history: ChatHistoryItem[];
  tools: unknown[];
  systemPrompt: string;
}) => Promise<{
  reply: string;
  tool_trace: ToolTraceItem[];
  ui_cards: AgentUiCard[];
}>;

export type RunAgentTurnResult = {
  reply: string;
  tool_trace: ToolTraceItem[];
  ui_cards: AgentUiCard[];
};

function findProvidersFailure(error: unknown): AllProvidersFailedError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    if (current instanceof AllProvidersFailedError) return current;
    if (typeof current === "object" && "cause" in current) {
      current = (current as { cause?: unknown }).cause;
      continue;
    }
    break;
  }
  return null;
}

export function createChowkSetuAgent(config: {
  repo: ChowkSetuRepository;
  now?: Date;
  modelId?: string;
  uiLanguage?: string;
  collector?: AgentTurnCollector;
  sessionMobile?: string | null;
  mode?: AgentMode;
}) {
  const {
    repo,
    now,
    modelId,
    uiLanguage,
    collector: externalCollector,
    sessionMobile,
    mode = "customer",
  } = config;
  const collector: AgentTurnCollector = externalCollector ?? {
    tool_trace: [],
    ui_cards: [],
  };

  const model = buildAgentModel({ modelIdOverride: modelId });

  const tools = createAgentTools({
    repo,
    now,
    collector,
    sessionMobile,
    mode,
  });

  const agent = new Agent({
    model,
    systemPrompt: buildSystemPrompt(
      getNowIST(now),
      uiLanguage,
      sessionMobile,
      mode,
    ),
    tools,
  });

  return { agent, collector };
}

export type AgentGeography = {
  state?: string;
  district?: string;
  hub_id?: string;
};

function buildTurnAttributes(config: {
  mode: AgentMode;
  uiLanguage?: string;
  history?: ChatHistoryItem[];
  messageLength: number;
  sessionMobile?: string | null;
  geo?: AgentGeography;
}) {
  return {
    "agent.mode": config.mode,
    "geo.state":
      config.geo?.state?.trim() || DEFAULT_STATE_CODE,
    "geo.district":
      config.geo?.district?.trim() || DEFAULT_DISTRICT_ID,
    "geo.hub_id": config.geo?.hub_id?.trim() || "all",
    "chat.ui_language": config.uiLanguage ?? "auto",
    "chat.history_length": config.history?.length ?? 0,
    "chat.message_length": config.messageLength,
    "chat.session_authenticated": Boolean(config.sessionMobile),
  };
}

export async function runAgentTurn(config: {
  repo: ChowkSetuRepository;
  message: string;
  history?: ChatHistoryItem[];
  now?: Date;
  uiLanguage?: string;
  sessionMobile?: string | null;
  mode?: AgentMode;
  geo?: AgentGeography;
  agentRunner?: AgentRunner;
  traceParent?: TraceSpan;
}): Promise<RunAgentTurnResult> {
  const {
    repo,
    message,
    history,
    now,
    uiLanguage,
    sessionMobile,
    agentRunner,
    traceParent,
  } = config;
  const mode: AgentMode = config.mode ?? "customer";
  const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };
  const nowIST = getNowIST(now);
  const turnAttributes = buildTurnAttributes({
    mode,
    uiLanguage,
    history,
    messageLength: message.length,
    sessionMobile,
    geo: config.geo,
  });

  if (agentRunner) {
    await initTracing();
    const mockTurnSpan = startSpan("chat.turn", turnAttributes, traceParent);
    mockTurnSpan.setAttributes(turnAttributes);
    try {
      const result = await agentRunner({
        message,
        history: history ?? [],
        tools: [],
        systemPrompt: buildSystemPrompt(
          nowIST,
          uiLanguage,
          sessionMobile,
          mode,
        ),
      });
      mockTurnSpan.setAttributes({
        "chat.outcome": "success",
        "chat.tool_count": result.tool_trace.length,
        "chat.ui_card_count": result.ui_cards.length,
      });
      return {
        ...result,
        reply: sanitizeString(result.reply),
      };
    } catch (err) {
      mockTurnSpan.fail(err);
      throw err;
    } finally {
      mockTurnSpan.end();
      await flushTracing();
    }
  }

  await initTracing();
  const turnSpan = startSpan("chat.turn", turnAttributes, traceParent);
  turnSpan.setAttributes(turnAttributes);

  try {
    const model = buildAgentModel({ traceParent: turnSpan });

    const tools = createAgentTools({
      repo,
      now,
      collector,
      sessionMobile,
      traceParent: turnSpan,
      mode,
    });

    const historyMessages: MessageData[] = (history ?? []).map((item) => ({
      role: item.role,
      content: [{ text: item.text }],
    }));

    const agent = new Agent({
      model,
      systemPrompt: buildSystemPrompt(
        nowIST,
        uiLanguage,
        sessionMobile,
        mode,
      ),
      tools,
      messages: historyMessages,
    });

    await agent.initialize();

    const invokePromise = agent.invoke(message);
    let timeoutReject = (_err: unknown) => {};
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutReject = reject;
    });
    const timeoutId = setTimeout(() => {
      timeoutReject(new Error("agent_invoke_timeout"));
    }, 45000);
    let result;
    try {
      result = await Promise.race([invokePromise, timeoutPromise]);
    } catch (err) {
      if (err instanceof Error && err.message === "agent_invoke_timeout") {
        turnSpan.setAttributes({ "chat.outcome": "timeout" });
        return {
          reply: "The assistant took too long to respond. Please try again or use direct booking on the /worker page.",
          tool_trace: collector.tool_trace,
          ui_cards: collector.ui_cards,
        };
      }
      const providersFailure = findProvidersFailure(err);
      if (providersFailure) {
        turnSpan.addEvent("llm.all_providers_failed_handled", {
          providers: providersFailure.failures
            .map((failure) => failure.provider)
            .join(","),
        });
        turnSpan.setAttributes({ "chat.outcome": "providers_unavailable" });
        return {
          reply: "The assistant is temporarily unavailable right now. Please try again in a moment or use direct booking on the /worker page.",
          tool_trace: collector.tool_trace,
          ui_cards: collector.ui_cards,
        };
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }

    turnSpan.setAttributes({
      "chat.outcome": "success",
      "chat.tool_count": collector.tool_trace.length,
      "chat.ui_card_count": collector.ui_cards.length,
    });

    return {
      reply: sanitizeString(result.toString()),
      tool_trace: collector.tool_trace,
      ui_cards: collector.ui_cards,
    };
  } catch (err) {
    turnSpan.fail(err);
    throw err;
  } finally {
    turnSpan.end();
    await flushTracing();
  }
}
