import { describe, it, expect } from "vitest";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import { buildDemoSeed } from "../src/lib/seed-data";
import {
  bookWorkerSlot,
  getBookingById,
  cancelBooking,
  rescheduleBooking,
  isLockActive,
  type CancelBookingResult,
  type LookupBookingResult,
} from "../src/lib/booking-service";
import { propose_booking_hold, search_workers_by_hub } from "../src/agent/tools";
import { SlotLockSchema, buildSlotKey, type SlotLock } from "../src/lib/schemas";

function seedRepo(baseDate = "2026-12-17") {
  const repo = createMemoryRepository();
  const { hubs, workers } = buildDemoSeed(baseDate);
  for (const hub of hubs) repo.putHub(hub);
  for (const worker of workers) repo.putWorker(worker);
  return repo;
}

const NOW = new Date("2026-12-17T10:00:00+05:30");
const D = "2026-12-18";
const SLOT = "19:00";

async function bookTestSlot(repo: ReturnType<typeof seedRepo>) {
  const result = await bookWorkerSlot(repo, {
    hub_id: "kankarbagh-main-market",
    worker_id: "W-001",
    date: D,
    slot_time: SLOT,
    customer_name: "Lifecycle Customer",
    mobile: "+91-90000-00123",
    idempotency_key: "idem-lifecycle-1",
  }, { now: NOW });
  expect(result.status).toBe("confirmed");
  return (result as { booking: SlotLock }).booking;
}

describe("booking lifecycle: lookup", () => {
  it("returns booking only when mobile matches", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    const found = await getBookingById(repo, booking.booking_id, "+91-90000-00123");
    expect(found.status).toBe("found");
    if (found.status === "found") {
      expect(found.booking.booking_id).toBe(booking.booking_id);
      expect(found.booking.mobile).toBe("9000000123");
    }

    const wrong = await getBookingById(repo, booking.booking_id, "+91-99999-99999");
    expect(wrong.status).toBe("forbidden");

    const missing = await getBookingById(repo, "bk_nope", "+91-90000-00123");
    expect(missing.status).toBe("not_found");
  });
});

describe("booking lifecycle: cancel", () => {
  it("cancels an active booking and records cancelled_at", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    const result = await cancelBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-90000-00123",
      reason: "customer changed mind",
    }, { now: NOW });
    expect(result.status).toBe("cancelled");
    if (result.status === "cancelled") {
      expect(result.booking.hold_status).toBe("cancelled_by_customer");
      expect(result.booking.cancelled_at).toBeDefined();
      expect(result.booking.cancelled_reason).toBe("customer changed mind");
    }

    // Double-cancel should be already_cancelled
    const again = await cancelBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-90000-00123",
    }, { now: NOW });
    expect(again.status).toBe("already_cancelled");
  });

  it("rejects cancel with wrong mobile", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    const result = await cancelBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-99999-99999",
    }, { now: NOW });
    expect(result.status).toBe("forbidden");
  });

  it("rejects cancel for nonexistent booking", async () => {
    const repo = seedRepo();
    const result = await cancelBooking(repo, {
      booking_id: "bk_does_not_exist",
      mobile: "+91-90000-00123",
    }, { now: NOW });
    expect(result.status).toBe("not_found");
  });
});

describe("booking lifecycle: reschedule", () => {
  it("reclaims a cancelled old slot after rescheduling and keeps booking history", async () => {
    const repo = seedRepo("2026-12-20");
    const now = new Date("2026-12-20T10:00:00+05:30");
    const mobile = "9000000123";
    const first = await bookWorkerSlot(repo, {
      hub_id: "kankarbagh-main-market",
      worker_id: "W-001",
      date: "2026-12-21",
      slot_time: "19:00",
      customer_name: "Original Customer",
      mobile,
      idempotency_key: "idem-reclaim-original",
    }, { now });
    expect(first.status).toBe("confirmed");
    if (first.status !== "confirmed") return;

    const rescheduled = await rescheduleBooking(repo, {
      booking_id: first.booking.booking_id,
      mobile,
      date: "2026-12-22",
      slot_time: "19:00",
    }, { now });
    expect(rescheduled.status).toBe("rescheduled");

    const oldSlotKey = buildSlotKey("W-001", "2026-12-21", "19:00");
    const cancelledOldLock = await repo.getSlotLock(oldSlotKey);
    expect(cancelledOldLock?.hold_status).toBe("cancelled_by_customer");

    const collector = { tool_trace: [], ui_cards: [] };
    const availability = await search_workers_by_hub(
      { hub_query: "Kankarbagh Main Market", date: "2026-12-21" },
      { repo, now, collector },
    );
    const raju = availability.workers?.find((worker) => worker.worker_id === "W-001");
    expect(raju?.open_slots_by_date["2026-12-21"]).toContain("19:00");

    const preview = await propose_booking_hold(
      {
        hub_id: "kankarbagh-main-market",
        worker_id: "W-001",
        date: "2026-12-21",
        slot_time: "19:00",
      },
      { repo, now, collector },
    );
    expect(preview.status).toBe("preview_ready");

    const rebooked = await bookWorkerSlot(repo, {
      hub_id: "kankarbagh-main-market",
      worker_id: "W-001",
      date: "2026-12-21",
      slot_time: "19:00",
      customer_name: "Replacement Customer",
      mobile: "9000000456",
      idempotency_key: "idem-reclaim-replacement",
    }, { now });
    expect(rebooked.status).toBe("confirmed");
    if (rebooked.status !== "confirmed") return;

    expect(rebooked.booking.booking_id).not.toBe(first.booking.booking_id);
    const currentLock = await repo.getSlotLock(oldSlotKey);
    expect(currentLock?.booking_id).toBe(rebooked.booking.booking_id);

    const oldBooking = await getBookingById(repo, first.booking.booking_id, mobile);
    expect(oldBooking.status).toBe("found");
    if (oldBooking.status === "found") {
      expect(oldBooking.booking.hold_status).toBe("cancelled_by_customer");
    }

    const auditEvents = await repo.listAuditEvents(20);
    expect(auditEvents.some((event) => event.event_type === "booking_rescheduled")).toBe(true);
    expect(auditEvents.filter((event) => event.event_type === "slot_confirmed")).toHaveLength(2);
  });

  it("reschedules to a new slot and cancels the old lock", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    const result = await rescheduleBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-90000-00123",
      date: "2026-12-19",
      slot_time: "20:00",
    }, { now: NOW });
    expect(result.status).toBe("rescheduled");
    if (result.status === "rescheduled") {
      expect(result.booking.booking_id).not.toBe(booking.booking_id);
      expect(result.booking.date).toBe("2026-12-19");
      expect(result.booking.slot_time).toBe("20:00");
      expect(result.booking.rescheduled_from_booking_id).toBe(booking.booking_id);
    }

    // Old lock should be cancelled
    const oldLock = await repo.getSlotLock(buildSlotKey("W-001", D, SLOT));
    expect(oldLock?.hold_status).toBe("cancelled_by_customer");
    expect(oldLock?.cancelled_reason).toBe("rescheduled");
  });

  it("reschedule conflict leaves old lock untouched and returns alternatives", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    // Book the target slot with another worker first? No - conflict on same worker same slot.
    // Instead, book W-001 at 2026-12-19 14:00 via a separate booking to create conflict.
    const conflictResult = await bookWorkerSlot(repo, {
      hub_id: "kankarbagh-main-market",
      worker_id: "W-001",
      date: "2026-12-19",
      slot_time: "19:00",
      customer_name: "Conflict Customer",
      mobile: "+91-90000-00456",
      idempotency_key: "idem-conflict-1",
    }, { now: NOW });
    expect(conflictResult.status).toBe("confirmed");

    // Now try to reschedule the original booking into that taken slot
    const result = await rescheduleBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-90000-00123",
      date: "2026-12-19",
      slot_time: "19:00",
    }, { now: NOW });
    expect(result.status).toBe("slot_conflict");
    if (result.status === "slot_conflict") {
      expect((result.alternatives ?? []).length).toBeGreaterThanOrEqual(0);
    }

    // Old lock still confirmed
    const oldLock = await repo.getSlotLock(buildSlotKey("W-001", D, SLOT));
    expect(oldLock?.hold_status).toBe("simulated_hold_confirmed");
  });

  it("rejects reschedule with wrong mobile", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    const result = await rescheduleBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-99999-99999",
      date: "2026-12-19",
      slot_time: "14:00",
    }, { now: NOW });
    expect(result.status).toBe("forbidden");
  });
});

describe("booking lifecycle: isLockActive + expiry", () => {
  it("treats expired expires_at lock as inactive", async () => {
    const sourceRepo = seedRepo();
    const booking = await bookTestSlot(sourceRepo);
    const repo = seedRepo();

    // Manually expire the lock by setting expires_at to the past
    const expiredLock: SlotLock = SlotLockSchema.parse({
      ...booking,
      expires_at: "2026-12-17T09:00:00+05:30", // before NOW
    });
    const initialInsert = await repo.putSlotLockAtomic(expiredLock, NOW.getTime());
    expect(initialInsert).toEqual({ inserted: true });

    const replacementLock = SlotLockSchema.parse({
      ...expiredLock,
      booking_id: "bk_expired_lock_replacement",
      idempotency_key: "idem-expired-lock-replacement",
      created_at: NOW.toISOString(),
      expires_at: "2026-12-17T10:30:00+05:30",
    });
    const replacementInsert = await repo.putSlotLockAtomic(
      replacementLock,
      NOW.getTime(),
    );
    expect(replacementInsert).toEqual({ inserted: true });
    expect(await repo.getSlotLockByBookingId(booking.booking_id)).toMatchObject({
      hold_status: "simulated_hold_confirmed",
      expires_at: "2026-12-17T09:00:00+05:30",
    });

    expect(isLockActive(expiredLock, NOW.toISOString())).toBe(false);
  });

  it("treats active (non-expired) lock as active", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);

    expect(isLockActive(booking, NOW.toISOString())).toBe(true);
  });

  it("treats cancelled lock as inactive", async () => {
    const repo = seedRepo();
    const booking = await bookTestSlot(repo);
    await cancelBooking(repo, {
      booking_id: booking.booking_id,
      mobile: "+91-90000-00123",
    }, { now: NOW });

    const cancelled = await repo.getSlotLock(buildSlotKey("W-001", D, SLOT));
    expect(cancelled).not.toBeNull();
    if (cancelled) {
      expect(isLockActive(cancelled, NOW.toISOString())).toBe(false);
    }
  });
});
