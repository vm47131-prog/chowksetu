import { describe, it, expect, vi } from "vitest";
import { buildDemoSeed } from "../src/lib/seed-data";
import {
  bookWorkerSlot,
  findBackupWorkers,
  markWorkerUnavailableAndRipple,
  registerWorkerWithHubCheck,
  getNowIST,
  type BookResult,
} from "../src/lib/booking-service";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import { DynamoDBRepository } from "../src/lib/repo/dynamodb-repo";
import {
  PutCommand,
  GetCommand,
  DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { buildSlotKey, computeBookingBreakdown } from "../src/lib/schemas";
import {
  WorkerProfileSchema,
  SlotLockSchema,
  type WorkerProfile,
} from "../src/lib/schemas";
import { normalizeHubId, findSimilarHubs } from "../src/lib/hub-normalizer";
import { getFreshnessStatus } from "../src/lib/freshness";
import { getServerRepo, resetMemoryDemoRepo } from "../src/lib/server-repo";
import { search_workers_by_hub } from "../src/agent/tools";

type Confirmed = Extract<BookResult, { status: "confirmed" }>;
type Idempotent = Extract<BookResult, { status: "idempotent_replay" }>;

const TEST_NOW = new Date("2026-12-17T10:00:00+05:30");

function istDateOffset(days: number): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5 * 60 * 60 * 1000 + 30 * 60 * 1000);
  ist.setUTCDate(ist.getUTCDate() + days);
  return ist.toISOString().slice(0, 10);
}

function seedRepo() {
  const repo = createMemoryRepository();
  const { hubs, workers } = buildDemoSeed("2026-12-17");
  for (const hub of hubs) repo.putHub(hub);
  for (const worker of workers) repo.putWorker(worker);
  return repo;
}

function baseBookInput(overrides: Record<string, unknown> = {}) {
  return {
    hub_id: "kankarbagh-main-market",
    worker_id: "W-002",
    date: "2026-12-18",
    slot_time: "19:00",
    customer_name: "Race Customer",
    mobile: "+91-90000-00000",
    idempotency_key: "idem-race-001",
    ...overrides,
  };
}

describe("booking-lock: 10-way race", () => {
  it("exactly 1 confirmed, 9 slot_conflict, backups present, audit 1 confirmed + 9 conflict", async () => {
    const repo = seedRepo();
    const target = buildDemoSeed("2026-12-17").raceDemoTarget;

    const requests = Array.from({ length: 10 }, (_, i) =>
      bookWorkerSlot(repo, {
        ...baseBookInput(),
        idempotency_key: `race-${i + 1}`,
        customer_name: `Customer ${i + 1}`,
        mobile: `+91-90000-${String(1000 + i).padStart(5, "0")}`,
      }, { now: TEST_NOW }),
    );

    const results = await Promise.all(requests);

    const confirmed = results.filter((r) => r.status === "confirmed") as Confirmed[];
    const conflicts = results.filter((r) => r.status === "slot_conflict");

    expect(confirmed.length).toBe(1);
    expect(conflicts.length).toBe(9);

    for (const c of conflicts) {
      expect(c.backup_workers.length).toBeGreaterThanOrEqual(1);
      const backup = c.backup_workers[0];
      expect(backup.worker.category).toBe("electrician");
      expect(backup.worker.hub_id).toBe(target.hub_id);
      expect(backup.worker.status).toBe("active");
      expect(backup.worker.worker_id).not.toBe(target.worker_id);
    }

    const audits = await repo.listAuditEvents(100);
    const confirmedAudits = audits.filter((a) => a.event_type === "slot_confirmed");
    const conflictAudits = audits.filter((a) => a.event_type === "slot_conflict");
    expect(confirmedAudits.length).toBe(1);
    expect(conflictAudits.length).toBe(9);
  });
});

describe("booking-lock: idempotent double-click", () => {
  it("sequential same idempotency_key -> confirmed then idempotent_replay, same booking_id", async () => {
    const repo = seedRepo();
    const input = baseBookInput({ idempotency_key: "idem-same-1" });

    const first = await bookWorkerSlot(repo, input, { now: TEST_NOW });
    expect(first.status).toBe("confirmed");
    const firstBookingId = (first as Confirmed).booking.booking_id;

    const second = await bookWorkerSlot(repo, input, { now: TEST_NOW });
    expect(second.status).toBe("idempotent_replay");
    expect((second as Idempotent).booking.booking_id).toBe(firstBookingId);
  });

  it("concurrent same idempotency_key -> one confirmed, one idempotent_replay, same booking_id, no slot_conflict", async () => {
    const repo = seedRepo();
    const input = baseBookInput({ idempotency_key: "idem-concurrent-1" });

    const results = await Promise.all([
      bookWorkerSlot(repo, input, { now: TEST_NOW }),
      bookWorkerSlot(repo, input, { now: TEST_NOW }),
    ]);

    const statuses = results.map((r) => r.status);
    expect(statuses.sort()).toEqual(["confirmed", "idempotent_replay"]);
    const c0 = results[0] as Confirmed;
    const c1 = results[1] as Confirmed;
    expect(c0.booking.booking_id).toBe(c1.booking.booking_id);
    expect(results.some((r) => r.status === "slot_conflict")).toBe(false);
  });
});

describe("booking-lock: fee snapshot immutability", () => {
  it("stored SlotLock keeps original fee after worker fee update", async () => {
    const repo = seedRepo();

    const booking = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      worker_id: "W-001",
      idempotency_key: "idem-fee-1",
      customer_name: "Fee Customer",
    }, { now: TEST_NOW });
    expect(booking.status).toBe("confirmed");
    const b = booking as Confirmed;
    expect(b.booking.appointment_fee_inr).toBe(300);
    expect(b.booking.slot_hold_amount_inr).toBe(0);
    expect(b.booking.balance_on_visit_inr).toBe(300);

    const existing = await repo.getWorker("kankarbagh-main-market", "W-001");
    const w2 = existing;
    if (!w2) throw new Error("worker missing");
    await repo.putWorker({
      ...w2,
      appointment_fee_inr: 450,
      slot_hold_amount_inr: 150,
    });

    const stored = await repo.getSlotLock(b.booking.slot_key);
    expect(stored).not.toBeNull();
    expect(stored!.appointment_fee_inr).toBe(300);
    expect(stored!.slot_hold_amount_inr).toBe(0);
    expect(stored!.balance_on_visit_inr).toBe(300);
  });
});

describe("booking-lock: zero-hold worker", () => {
  it("balance == fee and pay_full_on_visit", async () => {
    const repo = seedRepo();
    const booking = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      worker_id: "W-001",
      idempotency_key: "idem-zero-1",
      customer_name: "Zero Hold Customer",
    }, { now: TEST_NOW });
    expect(booking.status).toBe("confirmed");
    const b = booking as Confirmed;
    expect(b.booking.slot_hold_amount_inr).toBe(0);
    expect(b.booking.balance_on_visit_inr).toBe(b.booking.appointment_fee_inr);
    expect(b.breakdown.payment_mode).toBe("pay_full_on_visit");
  });
});

describe("booking-lock: IST past-date / past-time guard", () => {
  const now = new Date("2026-12-17T18:30:00+05:30");

  async function repoWithWorker() {
    const repo = createMemoryRepository();
    const hub = {
      hub_id: "test-hub",
      display_name: "Test Hub",
      city_area: "Test",
      aliases: [],
      created_at: "2026-12-01T09:00:00+05:30",
    };
    const worker = WorkerProfileSchema.parse({
      hub_id: "test-hub",
      worker_id: "W-TEST",
      name: "Test Worker",
      contact: "+91-90000-00000",
      category: "electrician",
      available_dates: ["2026-12-17", "2026-12-18"],
      available_slots: ["18:00", "19:00"],
      last_confirmed_at: "2026-12-17T10:00:00+05:30",
      status: "active",
      experience_years: 3,
      appointment_fee_inr: 300,
    });
    await repo.putHub(hub);
    await repo.putWorker(worker);
    return repo;
  }

  it("rejects past date", async () => {
    const repo = await repoWithWorker();
    const r = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      hub_id: "test-hub",
      worker_id: "W-TEST",
      date: "2026-12-16",
      slot_time: "19:00",
      idempotency_key: "idem-past-date",
      customer_name: "P",
      mobile: "9876543210",
    }, { now });
    expect(r.status).toBe("invalid_slot");
  });

  it("rejects passed slot today (18:00 <= 18:30)", async () => {
    const repo = await repoWithWorker();
    const r = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      hub_id: "test-hub",
      worker_id: "W-TEST",
      date: "2026-12-17",
      slot_time: "18:00",
      idempotency_key: "idem-past-time",
      customer_name: "P",
      mobile: "9876543210",
    }, { now });
    expect(r.status).toBe("invalid_slot");
  });

  it("allows future slot today (19:00 > 18:30)", async () => {
    const repo = await repoWithWorker();
    const r = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      hub_id: "test-hub",
      worker_id: "W-TEST",
      date: "2026-12-17",
      slot_time: "19:00",
      idempotency_key: "idem-future-today",
      customer_name: "P",
      mobile: "9876543210",
    }, { now });
    expect(r.status).toBe("confirmed");
  });

  it("allows tomorrow slot", async () => {
    const repo = await repoWithWorker();
    const r = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      hub_id: "test-hub",
      worker_id: "W-TEST",
      date: "2026-12-18",
      slot_time: "18:00",
      idempotency_key: "idem-future-tomorrow",
      customer_name: "P",
      mobile: "9876543210",
    }, { now });
    expect(r.status).toBe("confirmed");
  });
});

describe("booking-lock: cancellation ripple", () => {
  it("marks worker unavailable, cancels locks, returns backups, no auto-rebook", async () => {
    const repo = seedRepo();

    const booking = await bookWorkerSlot(repo, {
      ...baseBookInput(),
      worker_id: "W-001",
      idempotency_key: "idem-ripple-1",
      customer_name: "Ripple Customer",
    }, { now: TEST_NOW });
    expect(booking.status).toBe("confirmed");
    const b = booking as Confirmed;

    const beforeLock = await repo.getSlotLock(b.booking.slot_key);
    expect(beforeLock?.hold_status).toBe("simulated_hold_confirmed");

    const ripple = await markWorkerUnavailableAndRipple(
      repo,
      { hub_id: "kankarbagh-main-market", worker_id: "W-001", reason: "fog" },
      { now: TEST_NOW },
    );

    const afterWorker = await repo.getWorker("kankarbagh-main-market", "W-001");
    expect(afterWorker?.status).toBe("unavailable_fog_illness");

    const afterLock = await repo.getSlotLock(b.booking.slot_key);
    expect(afterLock?.hold_status).toBe("cancelled_by_worker");
    expect(afterLock?.appointment_fee_inr).toBe(300);

    expect(ripple.affected_bookings.length).toBeGreaterThanOrEqual(1);
    for (const ab of ripple.affected_bookings) {
      expect(ab.backup_workers.length).toBeGreaterThanOrEqual(1);
    }

    const allLocks = await repo.listSlotLocksByWorker("W-001");
    const confirmedAfter = allLocks.filter(
      (l) => l.hold_status === "simulated_hold_confirmed",
    );
    expect(confirmedAfter.length).toBe(0);
  });
});

describe("booking-lock: date-based worker unavailability", () => {
  it("hides worker from search on unavailable date, blocks booking, but available next day", async () => {
    const repo = seedRepo();
    const now = new Date("2026-12-17T10:00:00+05:30");

    // W-001 is active and available on both 2026-12-18 and 2026-12-19
    const worker = await repo.getWorker("kankarbagh-main-market", "W-001");
    if (!worker) throw new Error("worker not found");

    // Mark W-001 unavailable for 2026-12-18 only
    await repo.putWorker({
      ...worker,
      unavailable_dates: ["2026-12-18"],
    });

    // Search for 2026-12-18 should exclude W-001
    const searchResult = await search_workers_by_hub(
      { hub_query: "kankarbagh-main-market", date: "2026-12-18" },
      { repo, now, collector: { tool_trace: [], ui_cards: [] } },
    );
    expect(searchResult.status).toBe("success");
    if (searchResult.status === "success") {
      expect(
        (searchResult.workers ?? []).find((w) => w.worker_id === "W-001"),
      ).toBeUndefined();
    }

    // Booking for 2026-12-18 should be rejected as worker_unavailable
    const booking = await bookWorkerSlot(
      repo,
      {
        ...baseBookInput(),
        worker_id: "W-001",
        idempotency_key: "idem-unavailable-1",
        customer_name: "Test Customer",
        date: "2026-12-18",
      },
      { now },
    );
    expect(booking.status).toBe("worker_unavailable");

    // Booking for 2026-12-19 should still succeed
    const booking2 = await bookWorkerSlot(
      repo,
      {
        ...baseBookInput(),
        worker_id: "W-001",
        idempotency_key: "idem-unavailable-2",
        customer_name: "Test Customer 2",
        date: "2026-12-19",
      },
      { now },
    );
    expect(booking2.status).toBe("confirmed");
  });
});

describe("booking-lock: hub normalization guard", () => {
  it("similar hub found for kankar bagh mkt", async () => {
    const repo = seedRepo();
    const result = await registerWorkerWithHubCheck(repo, {
      hub_name: "kankar bagh mkt",
      confirm_new_hub: false,
      worker: {
        worker_id: "W-SIM",
        name: "Sim Worker",
        contact: "+91-90000-00000",
        category: "electrician",
        experience_years: 1,
        appointment_fee_inr: 200,
        slot_hold_amount_inr: 0,
        skills: [],
        seasonal_tags: [],
        available_dates: ["2026-12-18"],
        available_slots: ["19:00"],
        last_confirmed_at: "2026-12-17T10:00:00+05:30",
        status: "active",
        work_photo_urls: [],
        unavailable_dates: [],
      },
    });
    expect(result.status).toBe("similar_hub_found");
    expect(result.normalized_hub_id).toBe("kankar-bagh-mkt");
    expect(result.suggestions).toContain("Kankarbagh Main Market");
  });

  it("genuinely new hub registers with normalized hub_id", async () => {
    const repo = seedRepo();
    const result = await registerWorkerWithHubCheck(repo, {
      hub_name: "Boring Road Crossing",
      city_area: "Boring Road, Patna",
      confirm_new_hub: true,
      worker: {
        worker_id: "W-NEW",
        name: "New Worker",
        contact: "+91-90000-00000",
        category: "plumber",
        experience_years: 2,
        appointment_fee_inr: 250,
        slot_hold_amount_inr: 0,
        skills: [],
        seasonal_tags: [],
        available_dates: ["2026-12-18"],
        available_slots: ["19:00"],
        last_confirmed_at: "2026-12-17T10:00:00+05:30",
        status: "active",
        work_photo_urls: [],
        unavailable_dates: [],
      },
    });
    expect(result.status).toBe("registered");
    expect(result.hub?.hub_id).toBe("boring-road-crossing");
    expect(result.worker?.hub_id).toBe("boring-road-crossing");
  });

  it("scopes similar_hub_found checks to the requested district", async () => {
    const repo = seedRepo();
    const workerBase = {
      name: "District Worker",
      contact: "+91-90000-00000",
      category: "electrician" as const,
      experience_years: 1,
      appointment_fee_inr: 200,
      slot_hold_amount_inr: 0,
      skills: [],
      seasonal_tags: [],
      available_dates: ["2026-12-18"],
      available_slots: ["19:00"],
      last_confirmed_at: "2026-12-17T10:00:00+05:30",
      status: "active" as const,
      work_photo_urls: [],
      unavailable_dates: [],
    };

    const allowedInGaya = await registerWorkerWithHubCheck(repo, {
      hub_name: "kankar bagh mkt",
      district_id: "gaya",
      district_name: "Gaya",
      confirm_new_hub: false,
      worker: { ...workerBase, worker_id: "W-GAYA" },
    });
    expect(allowedInGaya.status).toBe("registered");
    expect(allowedInGaya.hub?.district_id).toBe("gaya");
    expect(allowedInGaya.hub?.district_name).toBe("Gaya");
    expect(allowedInGaya.hub?.geo_pk).toBe("BR#gaya");
    expect(allowedInGaya.worker?.district_id).toBe("gaya");
    expect(allowedInGaya.worker?.geo_pk).toBe("BR#gaya");

    const blockedInPatna = await registerWorkerWithHubCheck(repo, {
      hub_name: "kankar bagh mkt",
      district_id: "patna",
      confirm_new_hub: false,
      worker: { ...workerBase, worker_id: "W-PATNA" },
    });
    expect(blockedInPatna.status).toBe("similar_hub_found");
    expect(blockedInPatna.suggestions).toContain("Kankarbagh Main Market");

    const sameNameDifferentDistrict = await registerWorkerWithHubCheck(repo, {
      hub_name: "Danapur Bazaar",
      district_id: "gaya",
      district_name: "Gaya",
      confirm_new_hub: false,
      worker: { ...workerBase, worker_id: "W-DANAPUR-GAYA" },
    });
    expect(sameNameDifferentDistrict.status).toBe("registered");
    expect(sameNameDifferentDistrict.hub?.district_id).toBe("gaya");
    expect(sameNameDifferentDistrict.hub?.hub_id).not.toBe("danapur-bazaar");
  });
});

describe("booking-lock: DynamoDBRepository mocked client", () => {
  it("PutCommand ConditionExpression exact, ConditionalCheckFailedException -> inserted:false, getSlotLock ConsistentRead true", async () => {
    const send = vi.fn();
    const repo = new DynamoDBRepository({ send } as unknown as DynamoDBDocumentClient);

    const lock = SlotLockSchema.parse({
      slot_key: buildSlotKey("W-1", "2026-12-18", "19:00"),
      booking_id: "B-1",
      worker_id: "W-1",
      hub_id: "h-1",
      date: "2026-12-18",
      slot_time: "19:00",
      customer_name: "C",
      mobile: "M",
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 100,
      balance_on_visit_inr: 200,
      idempotency_key: "idem-k",
      hold_status: "simulated_hold_confirmed",
      created_at: "2026-12-17T10:00:00+05:30",
    });

    send.mockResolvedValueOnce({});
    const r1 = await repo.putSlotLockAtomic(lock);
    expect(r1).toEqual({ inserted: true });
    const putCmd = send.mock.calls[0][0];
    expect(putCmd instanceof PutCommand).toBe(true);
    expect(putCmd.input.ConditionExpression).toBe("attribute_not_exists(slot_key)");

    send.mockRejectedValueOnce({ name: "ConditionalCheckFailedException" } as any);
    const r2 = await repo.putSlotLockAtomic(lock);
    expect(r2).toEqual({ inserted: false });

    send.mockRejectedValueOnce(new Error("boom"));
    await expect(repo.putSlotLockAtomic(lock)).rejects.toThrow("boom");

    send.mockResolvedValueOnce({
      Item: { ...lock, record_type: "lock" },
    });
    await repo.getSlotLock(lock.slot_key);
    const getCmd = send.mock.calls[3][0];
    expect(getCmd instanceof GetCommand).toBe(true);
    expect(getCmd.input.ConsistentRead).toBe(true);
  });
});

describe("booking-lock: helpers", () => {
  it("getNowIST returns Asia/Kolkata date", () => {
    const d = new Date("2026-12-17T13:00:00Z"); // 18:30 IST
    const r = getNowIST(d);
    expect(r.date).toBe("2026-12-17");
    expect(r.minutes).toBe(18 * 60 + 30);
  });

  it("normalizeHubId and findSimilarHubs behave", () => {
    expect(normalizeHubId("Kankarbagh Main Market")).toBe("kankarbagh-main-market");
    const hubs = buildDemoSeed("2026-12-17").hubs;
    const sim = findSimilarHubs("kankar bagh mkt", hubs);
    expect(sim.map((h) => h.display_name).sort()).toEqual([
      "Kankarbagh Main Market",
    ]);
    const unrelated = findSimilarHubs("Patna Junction South", hubs);
    expect(unrelated).toEqual([]);
  });

  it("getFreshnessStatus thresholds", () => {
    const recent = getFreshnessStatus(
      "2026-12-17T10:00:00+05:30",
      new Date("2026-12-17T12:00:00+05:30"),
    );
    expect(recent.state).toBe("confirmed_recent");

    const stale = getFreshnessStatus(
      "2026-12-17T10:00:00+05:30",
      new Date("2026-12-18T12:00:00+05:30"),
    );
    expect(stale.state).toBe("unconfirmed_stale");

    const custom = getFreshnessStatus(
      "2026-12-17T10:00:00+05:30",
      new Date("2026-12-17T15:00:00+05:30"),
      4,
    );
    expect(custom.state).toBe("unconfirmed_stale");
  });

  it("computeBookingBreakdown and buildSlotKey", () => {
    expect(computeBookingBreakdown(300, 100)).toEqual({
      appointment_fee_inr: 300,
      slot_hold_amount_inr: 100,
      balance_on_visit_inr: 200,
      payment_mode: "partial_hold",
    });
    expect(computeBookingBreakdown(250, 0).payment_mode).toBe("pay_full_on_visit");
    expect(buildSlotKey("W-1", "2026-12-18", "19:00")).toBe("W-1#2026-12-18#19:00");
  });

  it("WorkerProfileSchema default slot_hold 0 and refine rejects hold>fee", () => {
    const base = {
      hub_id: "h", worker_id: "w", name: "N", contact: "C",
      category: "electrician", experience_years: 1, appointment_fee_inr: 300,
      available_dates: ["2026-12-18"], available_slots: ["19:00"],
      last_confirmed_at: "2026-12-17T10:00:00+05:30", status: "active",
    };
    const p = WorkerProfileSchema.parse(base);
    expect(p.slot_hold_amount_inr).toBe(0);
    expect(() =>
      WorkerProfileSchema.parse({ ...base, appointment_fee_inr: 100, slot_hold_amount_inr: 200 }),
    ).toThrow();
  });

  it("SlotLockSchema rejects mismatched balance", () => {
    expect(() =>
      SlotLockSchema.parse({
        slot_key: "k", booking_id: "b", worker_id: "w", hub_id: "h",
        date: "2026-12-18", slot_time: "19:00", customer_name: "C", mobile: "M",
        appointment_fee_inr: 300, slot_hold_amount_inr: 100,
        balance_on_visit_inr: 999, idempotency_key: "i",
        hold_status: "simulated_hold_confirmed", created_at: "2026-12-17T10:00:00+05:30",
      }),
    ).toThrow();
  });

  it("findBackupWorkers sorts confirmed_recent before stale, rating desc, fee asc", async () => {
    const repo = createMemoryRepository();
    const hub = {
      hub_id: "h-sort", display_name: "Sort Hub", city_area: "X", aliases: [], created_at: "2026-12-01T09:00:00+05:30",
    };
    await repo.putHub(hub);

    const now = new Date("2026-12-17T12:00:00+05:30");
    const recentConfirmed = "2026-12-17T11:00:00+05:30";
    const stale = "2026-12-16T10:00:00+05:30";

    const wStaleHighRating = WorkerProfileSchema.parse({
      hub_id: "h-sort", worker_id: "S1", name: "Stale High", contact: "C",
      category: "electrician", experience_years: 9, appointment_fee_inr: 100,
      available_dates: ["2026-12-18"], available_slots: ["19:00"],
      last_confirmed_at: stale, status: "active", rating: 5,
    });
    const wRecentLowRating = WorkerProfileSchema.parse({
      hub_id: "h-sort", worker_id: "S2", name: "Recent Low", contact: "C",
      category: "electrician", experience_years: 1, appointment_fee_inr: 400,
      available_dates: ["2026-12-18"], available_slots: ["19:00"],
      last_confirmed_at: recentConfirmed, status: "active", rating: 1,
    });
    await repo.putWorker(wStaleHighRating);
    await repo.putWorker(wRecentLowRating);

    const backups = await findBackupWorkers(repo, {
      hub_id: "h-sort", category: "electrician", date: "2026-12-18",
      slot_time: "19:00", exclude_worker_id: "X", now,
    });
    expect(backups.length).toBe(2);
    expect(backups[0].worker.worker_id).toBe("S2");
    expect(backups[1].worker.worker_id).toBe("S1");
  });
});

describe("booking-lock: server-repo reset", () => {
  it("resetMemoryDemoRepo resets subsequent getServerRepo() state", async () => {
    process.env.CHOWKSETU_BACKEND = "memory";
    // Ensure we're in memory mode
    const reset = await resetMemoryDemoRepo();
    expect(reset.backend_mode).toBe("memory");
    expect(reset.hubs_count).toBeGreaterThan(0);
    expect(reset.workers_count).toBeGreaterThan(0);

    const { repo } = await getServerRepo();
    const hubs = await repo.listHubs();
    expect(hubs.length).toBeGreaterThan(0);

    const workers = await repo.listAllWorkers();
    expect(workers.length).toBeGreaterThan(0);
  });

  it("resetMemoryDemoRepo clears existing bookings and re-allows the same idempotency key", async () => {
    process.env.CHOWKSETU_BACKEND = "memory";
    await resetMemoryDemoRepo();

    const futureDate = istDateOffset(1);
    const input = {
      ...baseBookInput(),
      date: futureDate,
      idempotency_key: "idem-reset-clear-1",
    };

    const { repo } = await getServerRepo();
    const booked = await bookWorkerSlot(repo, input, { now: TEST_NOW });
    expect(booked.status).toBe("confirmed");

    await resetMemoryDemoRepo();

    const { repo: repo2 } = await getServerRepo();
    expect((await repo2.listSlotLocksByWorker("W-002")).length).toBe(0);

    const replays = await bookWorkerSlot(repo2, input, { now: TEST_NOW });
    expect(replays.status).toBe("confirmed");
  });
});
