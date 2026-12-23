import { describe, it, expect, vi } from "vitest";
import { buildDemoSeed } from "../src/lib/seed-data";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import {
  search_workers_by_hub,
  get_worker_details,
  propose_booking_hold,
  book_worker_slot,
  lookup_booking,
  list_my_bookings,
  type AgentTurnCollector,
  type DisambiguationCandidate,
} from "../src/agent/tools";
import { buildSystemPrompt } from "../src/agent/instructions";
import { runAgentTurn } from "../src/agent/index";
import { bookWorkerSlot, findBackupWorkers } from "../src/lib/booking-service";
import {
  WorkerProfileSchema,
  SlotLockSchema,
  buildSlotKey,
  type WorkerProfile,
} from "../src/lib/schemas";

function seedRepo() {
  const repo = createMemoryRepository();
  const { hubs, workers } = buildDemoSeed("2026-12-17");
  for (const hub of hubs) repo.putHub(hub);
  for (const worker of workers) repo.putWorker(worker);
  return repo;
}

function callDeps(repo: ReturnType<typeof seedRepo>, now?: Date) {
  const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };
  return { repo, now, collector };
}

describe("agent-tools: fuzzy hub search + unavailable exclusion + stale tagging", () => {
  it("kankar bagh mkt resolves to Kankarbagh Main Market, excludes unavailable, tags stale", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(repo, new Date("2026-12-17T10:00:00+05:30"));
    const result = await search_workers_by_hub(
      { hub_query: "kankar bagh mkt" },
      { repo: r, now, collector },
    );

    expect(result.status).toBe("success");
    const hub = result.hub!;
    expect(hub.display_name).toBe("Kankarbagh Main Market");

    const workerIds = result.workers!.map((w) => w.worker_id);
    expect(workerIds).not.toContain("W-003");

    expect(workerIds).not.toContain("W-003");

    // Add a fixture worker that is active but stale at Kankarbagh
    const staleFixture = WorkerProfileSchema.parse({
      hub_id: "kankarbagh-main-market",
      worker_id: "W-STALE-FIX",
      name: "Stale Fixture Worker",
      contact: "+91-90000-00110",
      category: "plumber",
      skills: [],
      seasonal_tags: [],
      experience_years: 2,
      appointment_fee_inr: 200,
      slot_hold_amount_inr: 50,
      available_dates: ["2026-12-18"],
      available_slots: ["10:00"],
      last_confirmed_at: "2026-12-15T10:00:00+05:30",
      status: "active",
    });
    await r.putWorker(staleFixture);

    // Re-run search to include the new worker
    const result2 = await search_workers_by_hub(
      { hub_query: "kankar bagh mkt" },
      { repo: r, now, collector },
    );

    expect(result2.status).toBe("success");
    const wStale = result2.workers!.find((w) => w.worker_id === "W-STALE-FIX");
    expect(wStale).toBeDefined();
    expect(wStale!.freshness.state).toBe("unconfirmed_stale");

    const hubChoiceCards = collector.ui_cards.filter(
      (c) => c.type === "hub_choices",
    );
    expect(hubChoiceCards.length).toBe(0);
  });
});

describe("agent-tools: missing-date today + tomorrow IST slots", () => {
  it("filters past and locked slots, returns future slots", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(repo, new Date("2026-12-17T18:30:00+05:30"));

    const fixtureWorker = WorkerProfileSchema.parse({
      hub_id: "kankarbagh-main-market",
      worker_id: "W-FIXTURE",
      name: "Fixture Worker",
      contact: "+91-90000-00100",
      category: "electrician",
      skills: [],
      seasonal_tags: [],
      experience_years: 1,
      appointment_fee_inr: 200,
      slot_hold_amount_inr: 0,
      available_dates: ["2026-12-17", "2026-12-18"],
      available_slots: ["18:00", "19:00", "20:00", "10:00"],
      last_confirmed_at: "2026-12-17T10:00:00+05:30",
      status: "active",
    });
    await r.putWorker(fixtureWorker);

    const lock = SlotLockSchema.parse({
      slot_key: buildSlotKey("W-FIXTURE", "2026-12-17", "19:00"),
      booking_id: "B-FIXTURE",
      worker_id: "W-FIXTURE",
      hub_id: "kankarbagh-main-market",
      date: "2026-12-17",
      slot_time: "19:00",
      customer_name: "Pre-locked Customer",
      mobile: "+91-90000-00200",
      appointment_fee_inr: 200,
      slot_hold_amount_inr: 0,
      balance_on_visit_inr: 200,
      idempotency_key: "idem-fixture",
      hold_status: "simulated_hold_confirmed",
      created_at: "2026-12-17T09:00:00+05:30",
    });
    await r.putSlotLockAtomic(lock);

    const result = await search_workers_by_hub(
      { hub_query: "kankarbagh-main-market" },
      { repo: r, now, collector },
    );

    expect(result.status).toBe("success");
    const fixture = result.workers!.find((w) => w.worker_id === "W-FIXTURE");
    expect(fixture).toBeDefined();

    if (fixture) {
      expect(fixture.open_slots_by_date["2026-12-17"]).toEqual(["20:00"]);
      expect(fixture.open_slots_by_date["2026-12-18"]).toContain("10:00");
      expect(fixture.open_slots_by_date["2026-12-18"]).toContain("19:00");
    }
  });
});

describe("agent-tools: zero-guessing disambiguation", () => {
  it("Raju Electrician returns ambiguous_worker with 2 distinct hubs", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(repo, new Date("2026-12-17T10:00:00+05:30"));

    const result = await get_worker_details(
      { worker_id_or_name: "Raju Electrician" },
      { repo: r, now, collector },
    );

    expect(result.status).toBe("ambiguous_worker");
    if (result.status === "ambiguous_worker") {
      const typed = result as { status: "ambiguous_worker"; candidates: DisambiguationCandidate[] };
      expect(typed.candidates.length).toBe(2);
      const hubIds = typed.candidates.map((c) => c.hub_id);
      expect(new Set(hubIds).size).toBe(2);
      expect(hubIds).toContain("kankarbagh-main-market");
      expect(hubIds).toContain("bailey-road-chowk");
    }

    const disambCards = collector.ui_cards.filter(
      (c) => c.type === "worker_disambiguation",
    );
    expect(disambCards.length).toBe(1);
  });
});

describe("agent-tools: get_worker_details hub alias tolerance", () => {
  it("resolves short/aliased hub_id values before looking up the worker", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(repo, new Date("2026-12-17T10:00:00+05:30"));

    const unavailable = await get_worker_details(
      {
        worker_id_or_name: "Amit Electrician",
        hub_id: "kankarbagh",
        date: "2026-12-19",
        slot: "19:00",
      },
      { repo: r, now, collector },
    );
    expect(unavailable.status).toBe("worker_unavailable");

    const stale = await get_worker_details(
      { worker_id_or_name: "Ravi Carpenter", hub_id: "bailey_road" },
      { repo: r, now, collector },
    );
    expect(stale.status).toBe("success");
    if (stale.status === "success") {
      expect(stale.worker.worker_id).toBe("W-005");
    }

    const raju = await get_worker_details(
      { worker_id_or_name: "Raju Electrician", hub_id: "kankarbagh" },
      { repo: r, now, collector },
    );
    expect(raju.status).toBe("success");
    if (raju.status === "success") {
      expect(raju.worker.worker_id).toBe("W-001");
    }
  });
});

describe("agent-tools: read-only preview & zero-hold worker", () => {
  it("propose_booking_hold on W-001 makes 0 writes, returns pay_full_on_visit", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(repo, new Date("2026-12-17T10:00:00+05:30"));

    const locksBefore = await r.listSlotLocksByWorker("W-001");

    const result = await propose_booking_hold(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
      },
      { repo: r, now, collector },
    );

    if (result.status === "preview_ready") {
      const typed = result as { status: "preview_ready"; breakdown: { payment_mode: string } };
      expect(typed.breakdown.payment_mode).toBe("pay_full_on_visit");
    } else {
      throw new Error("Expected preview_ready status");
    }

    const locksAfter = await r.listSlotLocksByWorker("W-001");
    expect(locksAfter.length).toBe(locksBefore.length);

    const previewCards = collector.ui_cards.filter(
      (c) => c.type === "booking_preview",
    );
    expect(previewCards.length).toBe(1);
  });

  it("when slot is pre-locked, returns slot_conflict with backups", async () => {
    const repo = seedRepo();
    const { repo: r, now } = callDeps(repo, new Date("2026-12-17T10:00:00+05:30"));

    await book_worker_slot(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
        customer_name: "First Customer",
        mobile: "+91-90000-00300",
        idempotency_key: "idem-prelock-1",
        explicit_confirmed: true,
      },
      { repo: r, now, collector: { tool_trace: [], ui_cards: [] } },
    );

    const { repo: r2, now: now2, collector: collector2 } = callDeps(repo, now);
    const result = await propose_booking_hold(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
      },
      { repo: r2, now: now2, collector: collector2 },
    );

    expect(result.status).toBe("slot_conflict");
    if (result.status === "slot_conflict") {
      const typed = result as { status: "slot_conflict"; backup_workers: unknown[] };
      expect(typed.backup_workers.length).toBeGreaterThanOrEqual(1);
    }

    const conflictCards = collector2.ui_cards.filter(
      (c) => c.type === "slot_conflict",
    );
    expect(conflictCards.length).toBe(1);
  });
});

describe("agent-tools: explicit confirm -> atomic book -> replay -> conflict backup", () => {
  it("rejects an invalid mobile even when booking is explicitly confirmed", async () => {
    const repo = seedRepo();
    const target = buildDemoSeed("2026-12-17").raceDemoTarget;
    const { now, collector } = callDeps(
      repo,
      new Date("2026-12-17T10:00:00+05:30"),
    );

    const result = await book_worker_slot(
      {
        worker_id: target.worker_id,
        hub_id: target.hub_id,
        date: target.available_dates[0],
        slot_time: target.available_slots[0],
        customer_name: "Customer",
        mobile: "98765432109876543210",
        idempotency_key: "idem-invalid-mobile",
        explicit_confirmed: true,
      },
      { repo, now, collector },
    );

    expect(result.status).toBe("invalid_mobile");
    expect(collector.tool_trace[collector.tool_trace.length - 1]?.summary).toMatch(
      /10-digit Indian mobile/,
    );
    expect(
      (await repo.listSlotLocksByWorker(target.worker_id)).length,
    ).toBe(0);
  });

  it("full lifecycle on raceDemoTarget", async () => {
    const repo = seedRepo();
    const target = buildDemoSeed("2026-12-17").raceDemoTarget;
    const now = new Date("2026-12-17T10:00:00+05:30");

    {
      const { repo: r, now: n1, collector: c1 } = callDeps(repo, now);
      const r1 = await book_worker_slot(
        {
          worker_id: target.worker_id,
          hub_id: target.hub_id,
          date: target.available_dates[0],
          slot_time: target.available_slots[0],
          customer_name: "Customer 1",
          mobile: "+91-90000-00400",
          idempotency_key: "idem-lifecycle-1",
          explicit_confirmed: false,
        },
        { repo: r, now: n1, collector: c1 },
      );
      expect(r1.status).toBe("confirmation_required");
    }

    {
      const { repo: r, now: n2, collector: c2 } = callDeps(repo, now);
      const r2 = await book_worker_slot(
        {
          worker_id: target.worker_id,
          hub_id: target.hub_id,
          date: target.available_dates[0],
          slot_time: target.available_slots[0],
          customer_name: "Customer 2",
          mobile: "+91-90000-00500",
          idempotency_key: "idem-lifecycle-2",
          explicit_confirmed: true,
        },
        { repo: r, now: n2, collector: c2 },
      );
      expect(r2.status).toBe("confirmed");
      if (r2.status === "confirmed") {
        const confirmedCards = c2.ui_cards.filter(
          (c) => c.type === "booking_confirmed",
        );
        expect(confirmedCards.length).toBe(1);
        expect((confirmedCards[0] as any).is_replay).toBe(false);
      }
    }

    {
      const { repo: r, now: n3, collector: c3 } = callDeps(repo, now);
      const r3 = await book_worker_slot(
        {
          worker_id: target.worker_id,
          hub_id: target.hub_id,
          date: target.available_dates[0],
          slot_time: target.available_slots[0],
          customer_name: "Customer 2 replay",
          mobile: "+91-90000-00500",
          idempotency_key: "idem-lifecycle-2",
          explicit_confirmed: true,
        },
        { repo: r, now: n3, collector: c3 },
      );
      expect(r3.status).toBe("idempotent_replay");
      if (r3.status === "idempotent_replay") {
        const replayCards = c3.ui_cards.filter(
          (c) => c.type === "booking_confirmed",
        );
        expect(replayCards.length).toBe(1);
        expect((replayCards[0] as any).is_replay).toBe(true);
      }
    }

    {
      const { repo: r, now: n4, collector: c4 } = callDeps(repo, now);
      const r4 = await book_worker_slot(
        {
          worker_id: target.worker_id,
          hub_id: target.hub_id,
          date: target.available_dates[0],
          slot_time: target.available_slots[0],
          customer_name: "Customer 3",
          mobile: "+91-90000-00600",
          idempotency_key: "idem-lifecycle-3",
          explicit_confirmed: true,
        },
        { repo: r, now: n4, collector: c4 },
      );
      expect(r4.status).toBe("slot_conflict");
      if (r4.status === "slot_conflict") {
        expect(r4.backup_workers.length).toBeGreaterThanOrEqual(1);
      }
      const conflictCards = c4.ui_cards.filter(
        (c) => c.type === "slot_conflict",
      );
      expect(conflictCards.length).toBe(1);
    }
  });
});

describe("agent-tools: runAgentTurn + buildSystemPrompt", () => {
  it("mocked agentRunner passes result cleanly", async () => {
    const mockRunner = vi.fn().mockResolvedValue({
      reply: "Namaste! I found electricians at Kankarbagh Main Market.",
      tool_trace: [{ tool: "search_workers_by_hub", status: "success", summary: "Found workers" }],
      ui_cards: [{ type: "worker_list", hub: { hub_id: "x", display_name: "X", city_area: "", aliases: [], created_at: "" }, workers: [] }],
    });

    const result = await runAgentTurn({
      repo: seedRepo(),
      message: "electrician chahiye",
      now: new Date("2026-12-17T10:00:00+05:30"),
      agentRunner: mockRunner,
    });

    expect(result.reply).toContain("electricians");
    expect(result.tool_trace.length).toBe(1);
    expect(result.ui_cards.length).toBe(1);
    expect(mockRunner).toHaveBeenCalledTimes(1);
  });

  it("buildSystemPrompt includes same-language, missing-date, and 112 emergency boundary", () => {
    const prompt = buildSystemPrompt({ date: "2026-12-17", minutes: 630 });
    expect(prompt).toContain("LANGUAGE RULE");
    expect(prompt).toContain("exact same language and script");
    expect(prompt).toContain("today");
    expect(prompt).toContain("tomorrow");
    expect(prompt).toContain("112");
    expect(prompt).not.toContain("blockchain");
    expect(prompt).not.toContain("lockout");
  });

  it("buildSystemPrompt uiLanguage hint is included when uiLanguage is provided", () => {
    const prompt = buildSystemPrompt({ date: "2026-12-17", minutes: 630 }, "bhojpuri");
    expect(prompt).toContain('UI LANGUAGE HINT');
    expect(prompt).toContain('"bhojpuri"');
  });

  it("buildSystemPrompt omits uiLanguage hint when uiLanguage is not provided", () => {
    const prompt = buildSystemPrompt({ date: "2026-12-17", minutes: 630 });
    expect(prompt).not.toContain("UI LANGUAGE HINT");
  });

  it("buildSystemPrompt contains any-language mirroring rule", () => {
    const prompt = buildSystemPrompt({ date: "2026-12-17", minutes: 630 }, "tamil");
    expect(prompt).toContain("ANY-LANGUAGE MIRRORING");
    expect(prompt).toContain("Tamil");
    expect(prompt).toContain("LOW-LITERACY CLARITY");
    expect(prompt).toContain("TOOL-CALL NORMALIZATION RULE");
    expect(prompt).toContain("transliterate");
  });

  it("buildSystemPrompt includes only a masked session mobile and mismatch guidance", () => {
    const prompt = buildSystemPrompt(
      { date: "2026-12-17", minutes: 630 },
      undefined,
      "9876543210",
    );

    expect(prompt).toContain("logged in with mobile 98****3210");
    expect(prompt).toContain("OWNERSHIP MISMATCH RULE");
    expect(prompt).toContain("Do NOT ask for a booking ID, date, service, or name");
    expect(prompt).not.toContain("9876543210");
  });

  it("runAgentTurn passes uiLanguage and session mobile context to the prompt", async () => {
    const captured: string[] = [];
    const mockRunner = vi.fn().mockImplementation((cfg: { systemPrompt: string }) => {
      captured.push(cfg.systemPrompt);
      return Promise.resolve({
        reply: "Namaste!",
        tool_trace: [],
        ui_cards: [],
      });
    });

    await runAgentTurn({
      repo: seedRepo(),
      message: "electrician chahiye",
      now: new Date("2026-12-17T10:00:00+05:30"),
      uiLanguage: "maithili",
      sessionMobile: "9876543210",
      agentRunner: mockRunner,
    });

    expect(mockRunner).toHaveBeenCalledTimes(1);
    expect(captured[0]).toContain("UI LANGUAGE HINT");
    expect(captured[0]).toContain('"maithili"');
    expect(captured[0]).toContain("98****3210");
    expect(captured[0]).not.toContain("9876543210");
  });
});

describe("agent-tools: smart alternatives & quick-reply data", () => {
  const HUB = "kankarbagh-main-market";
  const NOW = new Date("2026-12-17T10:00:00+05:30");
  const D = "2026-12-18";
  const NEXT = "2026-12-19";

  async function markUnavailable(repo: ReturnType<typeof seedRepo>, workerId: string, dates: string[]) {
    const w = await repo.getWorker(HUB, workerId);
    if (!w) throw new Error(`worker ${workerId} not found`);
    const merged = Array.from(new Set([...(w.unavailable_dates ?? []), ...dates]));
    await repo.putWorker({ ...w, unavailable_dates: merged });
  }

  async function makeElectrician(workerId: string, name: string, contact: string) {
    return WorkerProfileSchema.parse({
      hub_id: HUB,
      worker_id: workerId,
      name,
      contact,
      category: "electrician",
      skills: [],
      seasonal_tags: [],
      experience_years: 1,
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 0,
      available_dates: [D],
      available_slots: ["19:00"],
      last_confirmed_at: "2026-12-17T10:00:00+05:30",
      status: "active",
    });
  }

  it("(a) findBackupWorkers excludes an already-booked worker (regression)", async () => {
    const repo = seedRepo();
    const booked = await makeElectrician("W-BOOK", "Booked Electrician", "+91-90000-00901");
    const spare = await makeElectrician("W-SPARE", "Spare Electrician", "+91-90000-00902");
    await repo.putWorker(booked);
    await repo.putWorker(spare);

    const book = await bookWorkerSlot(
      repo,
      {
        hub_id: HUB,
        worker_id: "W-BOOK",
        date: D,
        slot_time: "19:00",
        customer_name: "Regression Customer",
        mobile: "+91-90000-00999",
        idempotency_key: "reg-1",
      },
      { now: NOW },
    );
    expect(book.status).toBe("confirmed");

    const backups = await findBackupWorkers(repo, {
      hub_id: HUB,
      category: "electrician",
      date: D,
      slot_time: "19:00",
      exclude_worker_id: "W-001",
      now: NOW,
    });
    const ids = backups.map((b) => b.worker.worker_id);
    expect(ids).not.toContain("W-BOOK");
    expect(ids).toContain("W-SPARE");
  });

  it("(b) unavailable on D returns next-day alternative + same-hub/trade backups", async () => {
    const repo = seedRepo();
    await markUnavailable(repo, "W-001", [D]);

    const result = await bookWorkerSlot(
      repo,
      {
        hub_id: HUB,
        worker_id: "W-001",
        date: D,
        slot_time: "19:00",
        customer_name: "Alt Customer",
        mobile: "+91-90000-00888",
        idempotency_key: "alt-1",
      },
      { now: NOW },
    );

    expect(result.status).toBe("worker_unavailable");
    if (result.status === "worker_unavailable") {
      expect(result.next_day_alternative).not.toBeNull();
      expect(result.next_day_alternative!.kind).toBe("same_worker_next_day");
      expect(result.next_day_alternative!.date).toBe(NEXT);
      expect(result.next_day_alternative!.slot_time).toBe("19:00");
      expect(result.backup_workers.length).toBeGreaterThanOrEqual(1);
      for (const b of result.backup_workers) {
        expect(b.worker.hub_id).toBe(HUB);
        expect(b.worker.category).toBe("electrician");
      }
      expect(result.alternatives).toBeDefined();
      expect(
        result.alternatives!.some(
          (a) => a.kind === "same_worker_next_day" && a.date === NEXT,
        ),
      ).toBe(true);
      expect(
        result.alternatives!.filter((a) => a.kind === "backup_worker").length,
      ).toBe(result.backup_workers.length);
    }
  });

  it("(c) all workers unavailable returns empty alternatives cleanly", async () => {
    const repo = seedRepo();
    await markUnavailable(repo, "W-001", [D, NEXT]);
    await markUnavailable(repo, "W-002", [D]);

    const result = await bookWorkerSlot(
      repo,
      {
        hub_id: HUB,
        worker_id: "W-001",
        date: D,
        slot_time: "19:00",
        customer_name: "No Alternative",
        mobile: "+91-90000-00777",
        idempotency_key: "alt-none",
      },
      { now: NOW },
    );

    expect(result.status).toBe("worker_unavailable");
    if (result.status === "worker_unavailable") {
      expect(result.backup_workers).toEqual([]);
      expect(result.next_day_alternative).toBeNull();
      expect(result.alternatives).toEqual([]);
    }
  });

  it("book_worker_slot pushes a worker_unavailable card with alternatives", async () => {
    const repo = seedRepo();
    await markUnavailable(repo, "W-001", [D]);
    const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };

    const result = await book_worker_slot(
      {
        worker_id: "W-001",
        hub_id: HUB,
        date: D,
        slot_time: "19:00",
        customer_name: "UI Alt",
        mobile: "+91-90000-00666",
        idempotency_key: "alt-ui",
        explicit_confirmed: true,
      },
      { repo, now: NOW, collector },
    );

    expect(result.status).toBe("worker_unavailable");
    const card = collector.ui_cards.find((c) => c.type === "worker_unavailable");
    expect(card).toBeDefined();
    if (card && card.type === "worker_unavailable") {
      expect((card.alternatives ?? []).length).toBeGreaterThanOrEqual(2);
      expect(card.next_day_alternative?.date).toBe(NEXT);
    }
  });
});

describe("agent-tools: date-aware get_worker_details + excluded workers", () => {
  const HUB = "kankarbagh-main-market";
  const NOW = new Date("2026-12-17T10:00:00+05:30");
  const D = "2026-12-18";
  const NEXT = "2026-12-19";

  async function overrideWorker(repo: ReturnType<typeof seedRepo>, workerId: string, overrides: Record<string, unknown>) {
    const existing = await repo.getWorker(HUB, workerId);
    if (!existing) throw new Error(`worker ${workerId} not found`);
    const parsed = WorkerProfileSchema.parse({ ...existing, ...overrides });
    await repo.putWorker(parsed);
    return parsed;
  }

  it("get_worker_details for Amit on D returns worker_unavailable with next-day alternative + backups", async () => {
    const repo = seedRepo();
    await overrideWorker(repo, "W-002", {
      available_dates: [D, NEXT],
      unavailable_dates: [D],
    });

    const result = await get_worker_details(
      { worker_id_or_name: "Amit", hub_id: HUB, date: D },
      { repo, now: NOW, collector: { tool_trace: [], ui_cards: [] } },
    );

    expect(result.status).toBe("worker_unavailable");
    if (result.status === "worker_unavailable") {
      expect(result.reason).toBe("worker_unavailable_on_date");
      expect(result.next_day_alternative).not.toBeNull();
      expect(result.next_day_alternative!.date).toBe(NEXT);
      expect(result.next_day_alternative!.slot_time).toBe("19:00");
      expect(result.backup_workers.length).toBeGreaterThanOrEqual(1);
      expect(result.alternatives.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("get_worker_details pushes worker_unavailable card with alternatives", async () => {
    const repo = seedRepo();
    await overrideWorker(repo, "W-002", {
      available_dates: [D, NEXT],
      unavailable_dates: [D],
    });
    const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };

    const result = await get_worker_details(
      { worker_id_or_name: "Amit", hub_id: HUB, date: D },
      { repo, now: NOW, collector },
    );

    expect(result.status).toBe("worker_unavailable");
    const card = collector.ui_cards.find((c) => c.type === "worker_unavailable");
    expect(card).toBeDefined();
    if (card && card.type === "worker_unavailable") {
      expect(card.next_day_alternative?.date).toBe(NEXT);
      expect((card.alternatives ?? []).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("all alternatives unavailable returns empty alternatives cleanly", async () => {
    const repo = seedRepo();
    await overrideWorker(repo, "W-002", {
      available_dates: [D],
      unavailable_dates: [D],
      available_slots: ["19:00"],
    });
    await overrideWorker(repo, "W-001", { unavailable_dates: [D] });

    const result = await get_worker_details(
      { worker_id_or_name: "Amit", hub_id: HUB, date: D },
      { repo, now: NOW, collector: { tool_trace: [], ui_cards: [] } },
    );

    expect(result.status).toBe("worker_unavailable");
    if (result.status === "worker_unavailable") {
      expect(result.next_day_alternative).toBeNull();
      expect(result.backup_workers).toEqual([]);
      expect(result.alternatives).toEqual([]);
    }
  });

  it("search_workers_by_hub lists workers excluded by unavailable_dates", async () => {
    const repo = seedRepo();
    await overrideWorker(repo, "W-001", { unavailable_dates: [D] });

    const result = await search_workers_by_hub(
      { hub_query: HUB, date: D },
      { repo, now: NOW, collector: { tool_trace: [], ui_cards: [] } },
    );

    const workerIds = result.workers!.map((w) => w.worker_id);
    expect(workerIds).not.toContain("W-001");
    const excluded = result.excluded_unavailable_workers!;
    expect(excluded).toBeDefined();
    const excludedIds = excluded.map((w) => w.worker_id);
    expect(excludedIds).toContain("W-001");
  });
});

describe("agent-tools: session booking ownership", () => {
  it("requires authentication to list bookings", async () => {
    const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };
    const result = await list_my_bookings({
      repo: seedRepo(),
      collector,
    });

    expect(result).toEqual({
      ok: false,
      error: "auth_required",
      message: "Please log in to view your bookings.",
    });
  });

  it("lists only bookings owned by the authenticated session, newest first", async () => {
    const repo = seedRepo();
    const first = SlotLockSchema.parse({
      slot_key: buildSlotKey("W-001", "2026-12-21", "18:00"),
      booking_id: "booking-owned-older",
      worker_id: "W-001",
      hub_id: "kankarbagh-main-market",
      date: "2026-12-21",
      slot_time: "18:00",
      customer_name: "Account Owner",
      mobile: "9876543210",
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 50,
      balance_on_visit_inr: 250,
      idempotency_key: "idem-owned-older",
      hold_status: "simulated_hold_confirmed",
      created_at: "2026-12-17T09:00:00+05:30",
    });
    const second = SlotLockSchema.parse({
      ...first,
      slot_key: buildSlotKey("W-001", "2026-12-22", "18:00"),
      booking_id: "booking-owned-newer",
      date: "2026-12-22",
      idempotency_key: "idem-owned-newer",
      created_at: "2026-12-17T10:00:00+05:30",
    });
    const otherOwner = SlotLockSchema.parse({
      ...first,
      slot_key: buildSlotKey("W-001", "2026-12-23", "18:00"),
      booking_id: "booking-other-owner",
      date: "2026-12-23",
      mobile: "9000000123",
      idempotency_key: "idem-other-owner",
      created_at: "2026-12-17T11:00:00+05:30",
    });
    await repo.putSlotLockAtomic(first);
    await repo.putSlotLockAtomic(second);
    await repo.putSlotLockAtomic(otherOwner);

    const result = await list_my_bookings({
      repo,
      collector: { tool_trace: [], ui_cards: [] },
      sessionMobile: "9876543210",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bookings.map((booking) => booking.booking_id)).toEqual([
      "booking-owned-newer",
      "booking-owned-older",
    ]);
    expect(result.bookings[0]).toMatchObject({
      worker_name: "Raju Electrician",
      hub_name: "Kankarbagh Main Market",
      date: "2026-12-22",
      time_slot: "18:00",
      fee: 300,
    });
    expect(JSON.stringify(result.bookings)).not.toContain("9876543210");
  });

  it("matches bookings stored with a formatted mobile against a normalized session mobile", async () => {
    const repo = seedRepo();
    const lock = SlotLockSchema.parse({
      slot_key: buildSlotKey("W-001", "2026-12-21", "18:00"),
      booking_id: "booking-formatted-mobile",
      worker_id: "W-001",
      hub_id: "kankarbagh-main-market",
      date: "2026-12-21",
      slot_time: "18:00",
      customer_name: "Formatted Mobile Owner",
      mobile: "+91 98765 43210",
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 50,
      balance_on_visit_inr: 250,
      idempotency_key: "idem-formatted-mobile",
      hold_status: "simulated_hold_confirmed",
      created_at: "2026-12-17T09:00:00+05:30",
    });
    await repo.putSlotLockAtomic(lock);

    const result = await list_my_bookings({
      repo,
      collector: { tool_trace: [], ui_cards: [] },
      sessionMobile: "9876543210",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bookings.map((b) => b.booking_id)).toEqual([
      "booking-formatted-mobile",
    ]);
    expect(result.bookings[0]).toMatchObject({
      worker_name: "Raju Electrician",
      hub_name: "Kankarbagh Main Market",
      date: "2026-12-21",
      time_slot: "18:00",
      fee: 300,
    });
  });

  it("excludes archived BKG# bookings from list_my_bookings", async () => {
    const repo = seedRepo();
    const oldLock = SlotLockSchema.parse({
      slot_key: buildSlotKey("W-001", "2026-12-21", "19:00"),
      booking_id: "booking-archived",
      worker_id: "W-001",
      hub_id: "kankarbagh-main-market",
      date: "2026-12-21",
      slot_time: "19:00",
      customer_name: "Old Customer",
      mobile: "9876543210",
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 50,
      balance_on_visit_inr: 250,
      idempotency_key: "idem-archived",
      hold_status: "simulated_hold_confirmed",
      created_at: "2026-12-17T09:00:00+05:30",
      expires_at: "2026-12-17T09:30:00+05:30",
    });
    const newLock = SlotLockSchema.parse({
      slot_key: buildSlotKey("W-001", "2026-12-21", "19:00"),
      booking_id: "booking-active",
      worker_id: "W-001",
      hub_id: "kankarbagh-main-market",
      date: "2026-12-21",
      slot_time: "19:00",
      customer_name: "New Customer",
      mobile: "9876543210",
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 50,
      balance_on_visit_inr: 250,
      idempotency_key: "idem-active",
      hold_status: "simulated_hold_confirmed",
      created_at: "2026-12-20T10:00:00+05:30",
    });
    await repo.putSlotLockAtomic(oldLock);
    const inserted = await repo.putSlotLockAtomic(newLock);
    expect(inserted).toEqual({ inserted: true });

    const result = await list_my_bookings({
      repo,
      collector: { tool_trace: [], ui_cards: [] },
      sessionMobile: "9876543210",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bookings.map((b) => b.booking_id)).toEqual([
      "booking-active",
    ]);
    expect(result.bookings.map((b) => b.booking_id)).not.toContain(
      "booking-archived",
    );
    expect(result.bookings[0]).toMatchObject({
      worker_name: "Raju Electrician",
      hub_name: "Kankarbagh Main Market",
      date: "2026-12-21",
      time_slot: "19:00",
      fee: 300,
    });
  });

  it("rejects a supplied mobile that differs from the authenticated session", async () => {
    const collector: AgentTurnCollector = { tool_trace: [], ui_cards: [] };
    const result = await lookup_booking(
      { booking_id: "missing-booking", mobile: "9000000000" },
      {
        repo: seedRepo(),
        collector,
        sessionMobile: "9876543210",
      },
    );

    expect(result.status).toBe("ownership_mismatch");
    expect(collector.tool_trace.at(-1)?.status).toBe("ownership_mismatch");
  });

  it("propose_booking_hold auto-uses sessionMobile when mobile is omitted", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(
      repo,
      new Date("2026-12-17T10:00:00+05:30"),
    );

    const result = await propose_booking_hold(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
        customer_name: "Session User",
      },
      { repo: r, now, collector, sessionMobile: "9876543210" },
    );

    expect(result.status).toBe("preview_ready");
    const previewCards = collector.ui_cards.filter(
      (c) => c.type === "booking_preview",
    );
    expect(previewCards.length).toBe(1);
    const previewCard = previewCards[0] as {
      type: "booking_preview";
      mobile?: string;
    };
    expect(previewCard.mobile).toBe("9876543210");
  });

  it("book_worker_slot auto-uses sessionMobile when mobile is omitted", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(
      repo,
      new Date("2026-12-17T10:00:00+05:30"),
    );

    const result = await book_worker_slot(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
        customer_name: "Session User",
        idempotency_key: "idem-session-mobile",
        explicit_confirmed: true,
      },
      { repo: r, now, collector, sessionMobile: "9876543210" },
    );

    expect(result.status).toBe("confirmed");
    if (result.status === "confirmed") {
      expect(result.booking.mobile).toBe("9876543210");
    }
  });

  it("propose_booking_hold with mismatched mobile returns ownership_mismatch", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(
      repo,
      new Date("2026-12-17T10:00:00+05:30"),
    );

    const result = await propose_booking_hold(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
        customer_name: "Different User",
        mobile: "9999999999",
      },
      { repo: r, now, collector, sessionMobile: "9876543210" },
    );

    expect(result.status).toBe("ownership_mismatch");
    expect(result.status).not.toBe("invalid_mobile");
    expect(collector.tool_trace.at(-1)?.status).toBe("ownership_mismatch");
  });

  it("book_worker_slot with mismatched mobile returns ownership_mismatch", async () => {
    const repo = seedRepo();
    const { repo: r, now, collector } = callDeps(
      repo,
      new Date("2026-12-17T10:00:00+05:30"),
    );

    const result = await book_worker_slot(
      {
        worker_id: "W-001",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
        customer_name: "Different User",
        mobile: "7890654321",
        idempotency_key: "idem-mismatch",
        explicit_confirmed: true,
      },
      { repo: r, now, collector, sessionMobile: "9876543210" },
    );

    expect(result.status).toBe("ownership_mismatch");
    expect(result.status).not.toBe("invalid_mobile");
  });
});
