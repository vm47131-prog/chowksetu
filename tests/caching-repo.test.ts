import { describe, it, expect, vi } from "vitest";
import { createMemoryRepository } from "@/lib/repo/memory-repo";
import { CachingRepository } from "@/lib/repo/caching-repo";
import { buildDemoSeed } from "@/lib/seed-data";

async function setup() {
  const inner = createMemoryRepository();
  const { hubs, workers } = buildDemoSeed("2026-12-17");
  for (const hub of hubs) await inner.putHub(hub);
  for (const worker of workers) await inner.putWorker(worker);

  let now = 10_000;
  const repo = new CachingRepository(inner, {
    ttlMs: 5_000,
    now: () => now,
  });

  return {
    inner,
    repo,
    hubs,
    workers,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("CachingRepository", () => {
  it("caches only the four catalog readers: listHubs, getHub, listWorkersByHub, getWorker", async () => {
    const { inner, repo, hubs, workers } = await setup();
    const listHubs = vi.spyOn(inner, "listHubs");
    const getHub = vi.spyOn(inner, "getHub");
    const listWorkers = vi.spyOn(inner, "listWorkersByHub");
    const getWorker = vi.spyOn(inner, "getWorker");

    const firstHubs = await repo.listHubs();
    const secondHubs = await repo.listHubs();
    expect(listHubs).toHaveBeenCalledTimes(1);
    expect(firstHubs).toHaveLength(4);
    expect(secondHubs).toHaveLength(4);

    await repo.getHub(hubs[0].hub_id);
    await repo.getHub(hubs[0].hub_id);
    expect(getHub).toHaveBeenCalledTimes(1);

    await repo.listWorkersByHub(workers[0].hub_id);
    await repo.listWorkersByHub(workers[0].hub_id);
    expect(listWorkers).toHaveBeenCalledTimes(1);

    await repo.getWorker(workers[0].hub_id, workers[0].worker_id);
    await repo.getWorker(workers[0].hub_id, workers[0].worker_id);
    expect(getWorker).toHaveBeenCalledTimes(1);
  });

  it("returns defensive clones so callers cannot mutate cached values", async () => {
    const { repo } = await setup();
    const first = await repo.listHubs();
    first[0].display_name = "Hacked Hub";
    first.pop();

    const second = await repo.listHubs();
    expect(second).toHaveLength(4);
    expect(second[0].display_name).not.toBe("Hacked Hub");
  });

  it("expires cached catalog entries after the TTL", async () => {
    const { inner, repo, hubs, advance } = await setup();
    const listHubs = vi.spyOn(inner, "listHubs");
    const getHub = vi.spyOn(inner, "getHub");

    await repo.listHubs();
    await repo.getHub(hubs[0].hub_id);
    expect(listHubs).toHaveBeenCalledTimes(1);
    expect(getHub).toHaveBeenCalledTimes(1);

    advance(4_999);
    await repo.listHubs();
    await repo.getHub(hubs[0].hub_id);
    expect(listHubs).toHaveBeenCalledTimes(1);
    expect(getHub).toHaveBeenCalledTimes(1);

    advance(1);
    await repo.listHubs();
    await repo.getHub(hubs[0].hub_id);
    expect(listHubs).toHaveBeenCalledTimes(2);
    expect(getHub).toHaveBeenCalledTimes(2);
  });

  it("invalidates catalog cache entries on hub and worker mutations", async () => {
    const { inner, repo, hubs, workers } = await setup();
    const listHubs = vi.spyOn(inner, "listHubs");
    const getHub = vi.spyOn(inner, "getHub");
    const listWorkers = vi.spyOn(inner, "listWorkersByHub");
    const getWorker = vi.spyOn(inner, "getWorker");

    await repo.listHubs();
    await repo.getHub(hubs[0].hub_id);
    await repo.listWorkersByHub(workers[0].hub_id);
    await repo.getWorker(workers[0].hub_id, workers[0].worker_id);

    await repo.putHub({ ...hubs[0], display_name: "Kankarbagh Updated" });
    await repo.listHubs();
    await repo.getHub(hubs[0].hub_id);
    expect(listHubs).toHaveBeenCalledTimes(2);
    expect(getHub).toHaveBeenCalledTimes(2);

    await repo.putWorker({ ...workers[0], name: "Raju Updated" });
    listWorkers.mockClear();
    getWorker.mockClear();
    await repo.listWorkersByHub(workers[0].hub_id);
    await repo.getWorker(workers[0].hub_id, workers[0].worker_id);
    expect(listWorkers).toHaveBeenCalledTimes(1);
    expect(getWorker).toHaveBeenCalledTimes(1);

    await repo.updateWorkerStatus(workers[0].hub_id, workers[0].worker_id, "unavailable_fog_illness");
    listWorkers.mockClear();
    getWorker.mockClear();
    await repo.listWorkersByHub(workers[0].hub_id);
    await repo.getWorker(workers[0].hub_id, workers[0].worker_id);
    expect(listWorkers).toHaveBeenCalledTimes(1);
    expect(getWorker).toHaveBeenCalledTimes(1);
  });

  it("never caches slot lock, audit, or all-worker reads", async () => {
    const { inner, repo, hubs, workers } = await setup();
    const getSlotLock = vi.spyOn(inner, "getSlotLock");
    const listByWorker = vi.spyOn(inner, "listSlotLocksByWorker");
    const listByHub = vi.spyOn(inner, "listSlotLocksByHub");
    const listByMobile = vi.spyOn(inner, "listSlotLocksByMobile");
    const listByBooking = vi.spyOn(inner, "getSlotLockByBookingId");
    const listAudit = vi.spyOn(inner, "listAuditEvents");
    const listAll = vi.spyOn(inner, "listAllWorkers");

    await repo.getSlotLock("slot-1");
    await repo.getSlotLock("slot-1");
    expect(getSlotLock).toHaveBeenCalledTimes(2);

    await repo.listSlotLocksByWorker(workers[0].worker_id);
    await repo.listSlotLocksByWorker(workers[0].worker_id);
    expect(listByWorker).toHaveBeenCalledTimes(2);

    await repo.listSlotLocksByHub(hubs[0].hub_id);
    await repo.listSlotLocksByHub(hubs[0].hub_id);
    expect(listByHub).toHaveBeenCalledTimes(2);

    await repo.listSlotLocksByMobile("9000000001");
    await repo.listSlotLocksByMobile("9000000001");
    expect(listByMobile).toHaveBeenCalledTimes(2);

    await repo.getSlotLockByBookingId("missing-booking");
    await repo.getSlotLockByBookingId("missing-booking");
    expect(listByBooking).toHaveBeenCalledTimes(2);

    await repo.listAuditEvents(10);
    await repo.listAuditEvents(10);
    expect(listAudit).toHaveBeenCalledTimes(2);

    await repo.listAllWorkers();
    await repo.listAllWorkers();
    expect(listAll).toHaveBeenCalledTimes(2);
  });

  it("passes slot lock mutations through directly without serving stale reads", async () => {
    const { inner, repo, workers } = await setup();
    const worker = workers[0];
    const slotKey = `${worker.worker_id}#2026-12-18#19:00`;
    const lock = {
      slot_key: slotKey,
      worker_id: worker.worker_id,
      hub_id: worker.hub_id,
      date: "2026-12-18",
      slot_time: "19:00",
      customer_name: "Test Customer",
      mobile: "9000000001",
      hold_status: "simulated_hold_confirmed" as const,
      appointment_fee_inr: worker.appointment_fee_inr,
      slot_hold_amount_inr: worker.slot_hold_amount_inr,
      balance_on_visit_inr: worker.appointment_fee_inr - worker.slot_hold_amount_inr,
      booking_id: "BK-TEST-1",
      created_at: "2026-12-17T10:00:00+05:30",
      idempotency_key: "idem-test",
    };

    const inserted = await repo.putSlotLockAtomic(lock, Date.parse("2026-12-17T10:00:00+05:30"));
    expect(inserted).toEqual({ inserted: true });
    const fetched = await repo.getSlotLock(slotKey);
    expect(fetched?.booking_id).toBe("BK-TEST-1");
    const raw = await inner.getSlotLock(slotKey);
    expect(raw?.booking_id).toBe("BK-TEST-1");
  });
});
