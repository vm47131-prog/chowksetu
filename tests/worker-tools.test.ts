import { describe, it, expect } from "vitest";
import { buildDemoSeed } from "../src/lib/seed-data";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import {
  createAgentTools,
  propose_worker_registration,
  confirm_worker_registration,
  set_worker_availability,
  type AgentToolDeps,
  type AgentTurnCollector,
} from "../src/agent/tools";
import { bookWorkerSlot } from "../src/lib/booking-service";
import { proposeWorkerRegistrationSchema } from "../src/agent/tools/worker-tools";

const NOW = new Date("2026-12-17T10:00:00+05:30");
const BOOK_DATE = "2026-12-18";
const BOOK_SLOT = "19:00";

async function seedRepo() {
  const repo = createMemoryRepository();
  const { hubs, workers } = buildDemoSeed("2026-12-17");
  for (const hub of hubs) await repo.putHub(hub);
  for (const worker of workers) await repo.putWorker(worker);
  return repo;
}

function makeCollector(): AgentTurnCollector {
  return { tool_trace: [], ui_cards: [] };
}

function registrationInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Test Mistri",
    category: "electrician" as const,
    hub_name: "Kankarbagh Main Market",
    appointment_fee_inr: 300,
    slot_hold_amount_inr: 50,
    available_dates: ["2026-12-18"],
    available_slots: ["19:00"],
    ...overrides,
  };
}

describe("worker-tools: mode-gated tool binding", () => {
  it("does not bind worker mutation tools in customer mode", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const names = createAgentTools({ repo, now: NOW, collector }).map(
      (t) => (t as unknown as { name: string }).name,
    );

    expect(names).toContain("search_workers_by_hub");
    expect(names).toContain("get_worker_details");
    expect(names).toContain("propose_booking_hold");
    expect(names).not.toContain("propose_worker_registration");
    expect(names).not.toContain("confirm_worker_registration");
    expect(names).not.toContain("set_worker_availability");
  });

  it("binds shared location tools plus worker tools in worker mode", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const names = createAgentTools({
      repo,
      now: NOW,
      collector,
      mode: "worker",
    }).map((t) => (t as unknown as { name: string }).name);

    expect(names).toEqual(
      expect.arrayContaining([
        "search_workers_by_hub",
        "get_worker_details",
        "propose_worker_registration",
        "confirm_worker_registration",
        "set_worker_availability",
      ]),
    );
    expect(names).not.toContain("propose_booking_hold");
    expect(names).not.toContain("book_worker_slot");
  });
});

describe("worker-tools: propose + confirm registration", () => {
  it("proposes read-only preview using session mobile and requires explicit confirmation", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const beforeCount = (await repo.listAllWorkers()).length;
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: "9000000001",
    };

    const preview: any = await propose_worker_registration(
      registrationInput({ contact: undefined }) as any,
      deps,
    );

    expect(preview.status).toBe("preview_ready");
    expect(preview.normalized_hub_id).toBe("kankarbagh-main-market");
    expect(preview.draft.contact_masked).toBe("90****0001");
    expect(JSON.stringify(preview)).not.toContain("9000000001");
    expect((await repo.listAllWorkers()).length).toBe(beforeCount);
    const previewCard = collector.ui_cards.find(
      (c) => c.type === "worker_registration_preview",
    );
    expect(previewCard).toBeDefined();
    if (previewCard && previewCard.type === "worker_registration_preview") {
      expect(previewCard.requires_confirmation).toBe(true);
      expect(previewCard.quick_replies?.map((r) => r.label)).toEqual([
        "Yes",
        "No",
      ]);
      expect(previewCard.draft.contact_masked).toBe("90****0001");
    }

    const denied: any = await confirm_worker_registration(
      {
        ...registrationInput({ contact: "9000000001" }),
        explicit_confirmed: false,
      } as any,
      deps,
    );
    expect(denied.status).toBe("confirmation_required");
    expect((await repo.listAllWorkers()).length).toBe(beforeCount);
    expect(
      collector.ui_cards.filter((c) => c.type === "worker_registered"),
    ).toHaveLength(0);
  });

  it("proposes registration with a raw mobile number when logged out", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: null,
    };

    const preview: any = await propose_worker_registration(
      registrationInput({ contact: "9876543210" }) as any,
      deps,
    );

    expect(preview.status).toBe("preview_ready");
    expect(preview.draft.contact_masked).toBe("98****3210");
    expect(JSON.stringify(preview)).not.toContain("9876543210");
    const card = collector.ui_cards.find(
      (c) => c.type === "worker_registration_preview",
    );
    expect(card).toBeDefined();
    if (card && card.type === "worker_registration_preview") {
      expect(card.draft.contact_masked).toBe("98****3210");
    }
  });

  it("coerces numeric contact and string fee through Zod validation", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: null,
    };

    const parsed: any = proposeWorkerRegistrationSchema.parse({
      name: "Test Mistri",
      category: "electrician",
      hub_name: "Kankarbagh Main Market",
      appointment_fee_inr: "300",
      contact: 9876543210,
      available_dates: ["2026-12-18"],
      available_slots: ["19:00"],
    });

    expect(parsed.contact).toBe("9876543210");
    expect(parsed.appointment_fee_inr).toBe(300);

    const preview: any = await propose_worker_registration(parsed as any, deps);
    expect(preview.status).toBe("preview_ready");
    expect(preview.draft.contact_masked).toBe("98****3210");
  });

  it("still rejects invalid contact values after coercion", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: null,
    };

    const parsed: any = proposeWorkerRegistrationSchema.parse({
      name: "Test Mistri",
      category: "electrician",
      hub_name: "Kankarbagh Main Market",
      appointment_fee_inr: 300,
      contact: 12345,
      available_dates: ["2026-12-18"],
      available_slots: ["19:00"],
    });
    expect(parsed.contact).toBe("12345");

    const result: any = await propose_worker_registration(parsed as any, deps);
    expect(result.status).toBe("invalid_mobile");
  });

  it("recovers the raw session mobile when the caller passes its masked display value as contact", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: "9876543210",
    };

    const preview: any = await propose_worker_registration(
      registrationInput({ contact: "98****3210" }) as any,
      deps,
    );

    expect(preview.status).toBe("preview_ready");
    expect(preview.draft.contact_masked).toBe("98****3210");
    expect(JSON.stringify(preview)).not.toContain("9876543210");
    const previewCard = collector.ui_cards.find(
      (c) => c.type === "worker_registration_preview",
    );
    expect(previewCard).toBeDefined();

    const confirmed: any = await confirm_worker_registration(
      {
        ...registrationInput({ contact: "98****3210" }),
        explicit_confirmed: true,
      } as any,
      deps,
    );
    expect(confirmed.status).toBe("registered");
  });

  it("still rejects truly invalid contact values", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: null,
    };

    const invalidDigits: any = await propose_worker_registration(
      registrationInput({ contact: "12345" }) as any,
      deps,
    );
    expect(invalidDigits.status).toBe("invalid_mobile");

    const invalidMask: any = await propose_worker_registration(
      registrationInput({ contact: "98****9999" }) as any,
      deps,
    );
    expect(invalidMask.status).toBe("invalid_mobile");

    const wrongSessionMask: any = await propose_worker_registration(
      registrationInput({ contact: "98****9999" }) as any,
      {
        repo,
        now: NOW,
        collector,
        sessionMobile: "9876543210",
      },
    );
    expect(wrongSessionMask.status).toBe("invalid_mobile");
  });

  it("persists worker and hub geo fields after explicit confirmation", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: "9000000001",
    };

    const confirmed: any = await confirm_worker_registration(
      {
        ...registrationInput({ contact: "9000000001" }),
        explicit_confirmed: true,
      } as any,
      deps,
    );

    expect(confirmed.status).toBe("registered");
    expect(confirmed.hub.district_id).toBe("patna");
    expect(confirmed.hub.geo_pk).toBe("BR#patna");
    expect(confirmed.worker.state_code).toBe("BR");
    expect(confirmed.worker.district_id).toBe("patna");
    expect(confirmed.worker.geo_pk).toBe("BR#patna");

    const persisted = (await repo.listAllWorkers()).find(
      (w) => w.worker_id === confirmed.worker.worker_id,
    );
    expect(persisted).toBeDefined();
    expect(persisted?.district_id).toBe("patna");
    expect(
      collector.ui_cards.some((c) => c.type === "worker_registered"),
    ).toBe(true);
  });

  it("runs district-scoped duplicate-hub checks", async () => {
    const repo = await seedRepo();
    const patnaCollector = makeCollector();
    const patnaDeps: AgentToolDeps = {
      repo,
      now: NOW,
      collector: patnaCollector,
    };

    const patnaPreview: any = await propose_worker_registration(
      registrationInput({ hub_name: "Kankarbagh", contact: "9000000001" }) as any,
      patnaDeps,
    );
    expect(patnaPreview.status).toBe("similar_hub_found");
    expect(patnaPreview.similar_hubs).toContain("Kankarbagh Main Market");

    const beforeCount = (await repo.listAllWorkers()).length;
    const blocked: any = await confirm_worker_registration(
      {
        ...registrationInput({ hub_name: "Kankarbagh", contact: "9000000001" }),
        explicit_confirmed: true,
      } as any,
      patnaDeps,
    );
    expect(blocked.status).toBe("similar_hub_found");
    expect((await repo.listAllWorkers()).length).toBe(beforeCount);

    const gayaCollector = makeCollector();
    const gayaDeps: AgentToolDeps = {
      repo,
      now: NOW,
      collector: gayaCollector,
    };
    const gayaPreview: any = await propose_worker_registration(
      registrationInput({
        hub_name: "Kankarbagh",
        district_id: "gaya",
        district_name: "Gaya",
        contact: "9000000009",
      }) as any,
      gayaDeps,
    );
    expect(gayaPreview.status).toBe("preview_ready");
    expect(gayaPreview.similar_hubs).toEqual([]);

    const gayaConfirm: any = await confirm_worker_registration(
      {
        ...registrationInput({
          hub_name: "Kankarbagh",
          district_id: "gaya",
          district_name: "Gaya",
          contact: "9000000009",
        }),
        explicit_confirmed: true,
      } as any,
      gayaDeps,
    );
    expect(gayaConfirm.status).toBe("registered");
    expect(gayaConfirm.hub.district_id).toBe("gaya");
    expect(gayaConfirm.hub.geo_pk).toBe("BR#gaya");
    expect(gayaConfirm.worker.district_id).toBe("gaya");
  });
});

describe("worker-tools: set_worker_availability guards and toggle", () => {
  it("refuses unauthenticated and mismatched sessions with masked numbers", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();

    const unauth: any = await set_worker_availability(
      { worker_id: "W-001", explicit_confirmed: true },
      { repo, now: NOW, collector },
    );
    expect(unauth.status).toBe("auth_required");
    expect(unauth.reason).toContain("90****0001");
    expect(unauth.reason).not.toContain("9000000001");

    const mismatch: any = await set_worker_availability(
      { worker_id: "W-001", explicit_confirmed: true },
      { repo, now: NOW, collector, sessionMobile: "9000000002" },
    );
    expect(mismatch.status).toBe("ownership_mismatch");
    expect(mismatch.reason).not.toContain("9000000001");
    expect(mismatch.reason).not.toContain("9000000002");
    expect(mismatch.reason).toContain("90****0001");
    expect(mismatch.reason).toContain("90****0002");

    const worker = await repo.getWorker("kankarbagh-main-market", "W-001");
    expect(worker?.status).toBe("active");
  });

  it("previews affected bookings and toggles availability only after confirmation", async () => {
    const repo = await seedRepo();
    const collector = makeCollector();
    const deps: AgentToolDeps = {
      repo,
      now: NOW,
      collector,
      sessionMobile: "9000000001",
    };

    const booking = await bookWorkerSlot(
      repo,
      {
        hub_id: "kankarbagh-main-market",
        worker_id: "W-001",
        date: BOOK_DATE,
        slot_time: BOOK_SLOT,
        customer_name: "Availability Test",
        mobile: "+91-90000-00900",
        idempotency_key: "idem-availability-1",
      },
      { now: NOW },
    );
    expect(booking.status).toBe("confirmed");

    const preview: any = await set_worker_availability(
      { worker_id: "W-001", explicit_confirmed: false, reason: "illness" },
      deps,
    );
    expect(preview.status).toBe("confirmation_required");
    expect(preview.affected_active_bookings).toBeGreaterThanOrEqual(1);
    expect(
      collector.ui_cards.some((c) => c.type === "worker_availability_preview"),
    ).toBe(true);
    expect(
      (await repo.getWorker("kankarbagh-main-market", "W-001"))?.status,
    ).toBe("active");

    const updated: any = await set_worker_availability(
      { worker_id: "W-001", explicit_confirmed: true, reason: "illness" },
      deps,
    );
    expect(updated.status).toBe("updated");
    expect(updated.new_status).toBe("unavailable_fog_illness");
    expect(updated.affected_bookings.length).toBeGreaterThanOrEqual(1);
    expect(
      (await repo.getWorker("kankarbagh-main-market", "W-001"))?.status,
    ).toBe("unavailable_fog_illness");

    const restored: any = await set_worker_availability(
      { worker_id: "W-001", explicit_confirmed: true },
      deps,
    );
    expect(restored.status).toBe("updated");
    expect(restored.new_status).toBe("active");
    expect(
      (await repo.getWorker("kankarbagh-main-market", "W-001"))?.status,
    ).toBe("active");
  });
});
