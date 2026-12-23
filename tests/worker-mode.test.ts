import { describe, it, expect, vi } from "vitest";

const traceCapture = vi.hoisted(() => ({
  spans: [] as Array<{
    name: string;
    initial: Record<string, unknown>;
    updates: Record<string, unknown>[];
  }>,
}));

vi.mock("@/lib/observability/trace", () => ({
  initTracing: vi.fn(async () => {}),
  flushTracing: vi.fn(async () => {}),
  startSpan: vi.fn(
    (name: string, attributes: Record<string, unknown> = {}) => {
      const record = {
        name,
        initial: attributes,
        updates: [] as Record<string, unknown>[],
      };
      traceCapture.spans.push(record);
      return {
        name,
        setAttributes: (attrs: Record<string, unknown>) => {
          record.updates.push(attrs);
        },
        addEvent: vi.fn(),
        fail: vi.fn(),
        end: vi.fn(),
        getContext: () => undefined,
      };
    },
  ),
}));

import { runAgentTurn } from "@/agent";
import { buildSystemPrompt } from "@/agent/instructions";
import { createMemoryRepository } from "@/lib/repo/memory-repo";

describe("worker-mode system prompt", () => {
  it("includes raw-mobile pass-through, reply-only masking, and optional experience rules", () => {
    const prompt = buildSystemPrompt(
      { date: "2026-12-17", minutes: 630 },
      undefined,
      null,
      "worker",
    );

    expect(prompt).toContain(
      "Never count, validate, mask, or reformat mobile digits yourself.",
    );
    expect(prompt).toContain(
      "Pass the user's raw mobile number exactly as typed, as a string, directly to `propose_worker_registration` / `confirm_worker_registration`.",
    );
    expect(prompt).toContain("Tool-side validation is authoritative.");
    expect(prompt).toContain(
      "Only ask again if the tool returns `invalid_mobile`.",
    );
    expect(prompt).toContain(
      "Never show or repeat a raw mobile number in your final reply; masking applies to replies only, not to tool arguments.",
    );
    expect(prompt).toContain(
      "When logged in (sessionMobile present), NEVER ask the user for their mobile number. Omit `contact` so the tool uses the saved session mobile.",
    );
    expect(prompt).toContain(
      "When NOT logged in, ask for mobile once and pass it raw as a quoted string.",
    );
    expect(prompt).toContain(
      "`experience_years` is optional and defaults to `0`; do not block registration by asking for experience unless the worker offers it.",
    );
    expect(prompt).toContain("contact (optional — uses session mobile if logged in)");
    expect(prompt).toContain("available_dates (optional, default [])");
    expect(prompt).toContain("available_slots (optional, default [])");
    expect(prompt).toContain("experience_years (optional, default 0)");
  });

  it("buildWorkerSystemPrompt (logged in) forbids asking for mobile and marks availability fields optional", () => {
    const prompt = buildSystemPrompt(
      { date: "2026-12-17", minutes: 630 },
      undefined,
      "9876543210",
      "worker",
    );

    expect(prompt).toContain(
      "NEVER ask the user for their mobile number",
    );
    expect(prompt).toContain(
      "Omit `contact` so the tool uses the saved session mobile",
    );
    expect(prompt).toContain("available_dates (optional, default [])");
    expect(prompt).toContain("available_slots (optional, default [])");
    expect(prompt).toContain(
      "Collect only the required fields (name, category, hub_name, appointment_fee_inr)",
    );
    expect(prompt).toContain(
      "immediately call `propose_worker_registration`",
    );
    expect(prompt).toContain(
      "Do NOT stall registration asking for `available_dates`, `available_slots`, or `experience_years`",
    );
  });

  it("buildWorkerSystemPrompt forbids search_workers_by_hub during hub collection", () => {
    const prompt = buildSystemPrompt(
      { date: "2026-12-17", minutes: 630 },
      undefined,
      null,
      "worker",
    );

    expect(prompt).toContain(
      "Do not call `search_workers_by_hub` when asking for the hub; just ask for the next missing field (e.g., fee or mobile).",
    );
  });
});

describe("worker-mode trace attributes", () => {
  it("records agent.mode and non-PII geo attributes on chat.turn", async () => {
    traceCapture.spans.length = 0;
    const agentRunner = vi.fn().mockResolvedValue({
      reply: "Namaste!",
      tool_trace: [],
      ui_cards: [],
    });

    await runAgentTurn({
      repo: createMemoryRepository(),
      message: "Mera registration karna hai",
      now: new Date("2026-12-17T10:00:00+05:30"),
      mode: "worker",
      geo: {
        state: "BR",
        district: "patna",
        hub_id: "kankarbagh-main-market",
      },
      agentRunner,
    });

    const turnSpan = traceCapture.spans.find((s) => s.name === "chat.turn");
    expect(turnSpan).toBeDefined();
    expect(turnSpan?.initial["agent.mode"]).toBe("worker");
    expect(turnSpan?.initial["geo.state"]).toBe("BR");
    expect(turnSpan?.initial["geo.district"]).toBe("patna");
    expect(turnSpan?.initial["geo.hub_id"]).toBe("kankarbagh-main-market");
    expect(turnSpan?.initial["chat.session_authenticated"]).toBe(false);

    expect(agentRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: [],
        systemPrompt: expect.stringContaining("WORKER MODE RULES"),
      }),
    );
  });

  it("defaults chat.turn to customer mode and default geo attributes", async () => {
    traceCapture.spans.length = 0;
    await runAgentTurn({
      repo: createMemoryRepository(),
      message: "electrician chahiye",
      now: new Date("2026-12-17T10:00:00+05:30"),
      agentRunner: vi.fn().mockResolvedValue({
        reply: "Namaste!",
        tool_trace: [],
        ui_cards: [],
      }),
    });

    const turnSpan = traceCapture.spans.find((s) => s.name === "chat.turn");
    expect(turnSpan?.initial["agent.mode"]).toBe("customer");
    expect(turnSpan?.initial["geo.state"]).toBe("BR");
    expect(turnSpan?.initial["geo.district"]).toBe("patna");
    expect(turnSpan?.initial["geo.hub_id"]).toBe("all");
  });
});
