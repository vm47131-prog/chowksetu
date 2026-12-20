import { Agent, type MessageData } from "@strands-agents/sdk";
import { GoogleModel } from "@strands-agents/sdk/models/google";
import {
  createAgentTools,
  type AgentToolDeps,
  type AgentTurnCollector,
  type ToolTraceItem,
  type AgentUiCard,
} from "./tools";
import { buildSystemPrompt } from "./instructions";
import { getNowIST } from "../lib/booking-service";
import type { ChowkSetuRepository } from "../lib/repo/types";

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

function resolveGeminiModelId(override?: string): string {
  return override ?? (process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash");
}

export function createChowkSetuAgent(config: {
  repo: ChowkSetuRepository;
  now?: Date;
  modelId?: string;
  uiLanguage?: string;
  collector?: AgentTurnCollector;
  sessionMobile?: string | null;
}) {
  const {
    repo,
    now,
    modelId,
    uiLanguage,
    collector: externalCollector,
    sessionMobile,
  } = config;
  const collector: AgentTurnCollector = externalCollector ?? {
    tool_trace: [],
    ui_cards: [],
  };

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is required. Set it in your environment or .env.local before running the live agent.",
    );
  }

  const model = new GoogleModel({
    apiKey,
    modelId: resolveGeminiModelId(modelId),
  });

  const tools = createAgentTools({ repo, now, collector, sessionMobile });

  const agent = new Agent({
    model,
    systemPrompt: buildSystemPrompt(getNowIST(now), uiLanguage, sessionMobile),
    tools,
  });

  return { agent, collector };
}

export async function runAgentTurn(config: {
  repo: ChowkSetuRepository;
  message: string;
  history?: ChatHistoryItem[];
  now?: Date;
  uiLanguage?: string;
  sessionMobile?: string | null;
  agentRunner?: AgentRunner;
}): Promise<RunAgentTurnResult> {
  const {
    repo,
    message,
    history,
    now,
    uiLanguage,
    sessionMobile,
    agentRunner,
  } = config;
  const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };
  const nowIST = getNowIST(now);

  if (agentRunner) {
    return agentRunner({
      message,
      history: history ?? [],
      tools: [],
      systemPrompt: buildSystemPrompt(nowIST, uiLanguage, sessionMobile),
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is required. Set it in your environment or .env.local before running the live agent.",
    );
  }

  const model = new GoogleModel({
    apiKey,
    modelId: resolveGeminiModelId(),
  });

  const tools = createAgentTools({ repo, now, collector, sessionMobile });

  const historyMessages: MessageData[] = (history ?? []).map((item) => ({
    role: item.role,
    content: [{ text: item.text }],
  }));

  const agent = new Agent({
    model,
    systemPrompt: buildSystemPrompt(nowIST, uiLanguage, sessionMobile),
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
      return {
        reply: "The assistant took too long to respond. Please try again or use direct booking on the /worker page.",
        tool_trace: collector.tool_trace,
        ui_cards: collector.ui_cards,
      };
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  return {
    reply: result.toString(),
    tool_trace: collector.tool_trace,
    ui_cards: collector.ui_cards,
  };
}
