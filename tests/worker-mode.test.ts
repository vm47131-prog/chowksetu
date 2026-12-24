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
import { LOCALES } from "@/components/chat/locales";
import { createMemoryRepository } from "@/lib/repo/memory-repo";

describe("Bhojpuri worker-mode locale", () => {
  it("defines Worker Mode quick actions and voice strings in Bhojpuri", () => {
    const locale = LOCALES.bho;

    expect({
      registerLabel: locale.worker_chip_register_label,
      registerMessage: locale.worker_chip_register_msg,
      unavailableLabel: locale.worker_chip_unavailable_label,
      unavailableMessage: locale.worker_chip_unavailable_msg,
      availableLabel: locale.worker_chip_available_label,
      availableMessage: locale.worker_chip_available_msg,
      categoryPrompt: locale.worker_category_prompt("मिस्तरी"),
      directForm: locale.worker_direct_form,
      autoSpeakOn: locale.auto_speak_on,
      autoSpeakOff: locale.auto_speak_off,
      autoSpeakTitle: locale.auto_speak_title,
      workerPlaceholder: locale.worker_placeholder,
      listening: locale.mic_listening,
      micHint: locale.mic_chrome_hint,
      micStop: locale.mic_stop_label,
      permissionNudge: locale.mic_permission_nudge,
      permissionTitle: locale.mic_denied_title,
      permissionStep1: locale.mic_denied_step_1,
      permissionStep2: locale.mic_denied_step_2,
      permissionRetry: locale.mic_denied_retry,
    }).toEqual({
      registerLabel: "रजिस्टर करीं",
      registerMessage: "हमरा वर्कर रजिस्ट्रेशन करे के बा",
      unavailableLabel: "आज उपलब्ध नइखी",
      unavailableMessage: "हम आज उपलब्ध नइखी",
      availableLabel: "फेर से उपलब्ध",
      availableMessage: "हम फेर से उपलब्ध बानी",
      categoryPrompt: "हम मिस्तरी के काम करेनी",
      directForm: "सीधे फॉर्म भरीं",
      autoSpeakOn: "🔊 आवाज चालू",
      autoSpeakOff: "🔇 आवाज बंद",
      autoSpeakTitle: "जवाब अपने आप बोल के सुनाई",
      workerPlaceholder: "बोलीं या इहाँ लिखीं...",
      listening: "सुनत बानी...",
      micHint: "माइक खातिर Chrome इस्तेमाल करीं",
      micStop: "आवाज बंद करीं",
      permissionNudge: '🎤 बोले खातिर ऊपर "Allow" दबाईं',
      permissionTitle: "माइक के अनुमति बंद बा",
      permissionStep1: "ऊपर i / 🔒 आइकन पर टैप करीं",
      permissionStep2: "🎤 माइक के ON / Allow करीं",
      permissionRetry: "फेर कोशिश करीं",
    });
  });
});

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
