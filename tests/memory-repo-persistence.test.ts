import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bookWorkerSlot } from "../src/lib/booking-service";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import { buildDemoSeed } from "../src/lib/seed-data";

describe("memory repository persistence", () => {
  it("reloads a booking from the configured JSON file", async () => {
    const tempDir = await mkdtemp(join(process.cwd(), ".memory-repo-reload-"));
    const filePath = join(tempDir, "store.json");
    const originalMemoryFile = process.env.CHOWKSETU_MEMORY_FILE;
    process.env.CHOWKSETU_MEMORY_FILE = filePath;

    try {
      const repo = createMemoryRepository();
      const { hubs, workers } = buildDemoSeed("2026-12-17");
      for (const hub of hubs) await repo.putHub(hub);
      for (const worker of workers) await repo.putWorker(worker);

      const result = await bookWorkerSlot(
        repo,
        {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-001",
          date: "2026-12-18",
          slot_time: "19:00",
          customer_name: "Persistence Customer",
          mobile: "+91-90000-00123",
          idempotency_key: "memory-persistence-reload",
        },
        { now: new Date("2026-12-17T10:00:00+05:30") },
      );
      if (result.status !== "confirmed") {
        throw new Error(`Expected a confirmed booking, got ${result.status}`);
      }

      const reloadedRepo = createMemoryRepository();
      const reloadedBooking = await reloadedRepo.getSlotLockByBookingId(
        result.booking.booking_id,
      );

      expect(reloadedBooking?.booking_id).toBe(result.booking.booking_id);
    } finally {
      if (originalMemoryFile === undefined) {
        delete process.env.CHOWKSETU_MEMORY_FILE;
      } else {
        process.env.CHOWKSETU_MEMORY_FILE = originalMemoryFile;
      }
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
