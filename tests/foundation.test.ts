import { describe, it, expect } from "vitest";
import {
  MarketHubSchema,
  WorkerProfileSchema,
  SlotLockSchema,
  computeBookingBreakdown,
  buildSlotKey,
  type MarketHub,
} from "../src/lib/schemas";
import { normalizeHubId, findSimilarHubs } from "../src/lib/hub-normalizer";
import { getFreshnessStatus } from "../src/lib/freshness";
import { buildDemoSeed } from "../src/lib/seed-data";

function baseWorker(overrides: Record<string, unknown> = {}) {
  return {
    hub_id: "kankarbagh-main-market",
    worker_id: "W-T1",
    name: "Test Worker",
    contact: "+91-90000-00001",
    category: "electrician" as const,
    experience_years: 3,
    appointment_fee_inr: 300,
    available_dates: ["2026-12-18"],
    available_slots: ["19:00"],
    last_confirmed_at: "2026-12-17T10:00:00+05:30",
    status: "active" as const,
    unavailable_dates: [],
    ...overrides,
  };
}

describe("WorkerProfileSchema", () => {
  it("defaults slot_hold_amount_inr to 0 when omitted", () => {
    const parsed = WorkerProfileSchema.parse(baseWorker());
    expect(parsed.slot_hold_amount_inr).toBe(0);
  });

  it("rejects slot_hold_amount_inr > appointment_fee_inr", () => {
    expect(() =>
      WorkerProfileSchema.parse({ ...baseWorker(), appointment_fee_inr: 300, slot_hold_amount_inr: 400 }),
    ).toThrow();
  });

  it("rejects negative fees", () => {
    expect(() => WorkerProfileSchema.parse({ ...baseWorker(), appointment_fee_inr: -50 })).toThrow();
  });
});

describe("computeBookingBreakdown", () => {
  it("fee=300, hold=100 -> balance=200", () => {
    const b = computeBookingBreakdown(300, 100);
    expect(b.appointment_fee_inr).toBe(300);
    expect(b.slot_hold_amount_inr).toBe(100);
    expect(b.balance_on_visit_inr).toBe(200);
  });

  it("fee=250, hold=0 -> balance=250 pay_full_on_visit", () => {
    const b = computeBookingBreakdown(250, 0);
    expect(b.balance_on_visit_inr).toBe(250);
    expect(b.payment_mode).toBe("pay_full_on_visit");
  });
});

describe("SlotLockSchema", () => {
  it("rejects mismatched balance_on_visit_inr", () => {
    expect(() =>
      SlotLockSchema.parse({
        slot_key: buildSlotKey("W-1", "2026-12-18", "19:00"),
        booking_id: "B-1",
        worker_id: "W-1",
        hub_id: "kankarbagh-main-market",
        date: "2026-12-18",
        slot_time: "19:00",
        customer_name: "Customer",
        mobile: "+91-90000-00000",
        appointment_fee_inr: 300,
        slot_hold_amount_inr: 100,
        balance_on_visit_inr: 999,
        idempotency_key: "idk-1",
        hold_status: "simulated_hold_confirmed",
        created_at: "2026-12-17T10:00:00+05:30",
      }),
    ).toThrow();
  });
});

describe("MarketHubSchema geo defaults", () => {
  it("applies Patna/Bihar defaults and computes geo_pk when omitted", () => {
    const parsed = MarketHubSchema.parse({
      hub_id: "test-hub",
      display_name: "Test Hub",
      city_area: "Test, Patna",
      aliases: [],
      created_at: "2026-12-01T09:00:00+05:30",
    });
    expect(parsed.state_code).toBe("BR");
    expect(parsed.state_name).toBe("Bihar");
    expect(parsed.district_id).toBe("patna");
    expect(parsed.district_name).toBe("Patna");
    expect(parsed.geo_pk).toBe("BR#patna");
  });
});

describe("normalizeHubId & findSimilarHubs", () => {
  const hubs: MarketHub[] = [
    {
      hub_id: "kankarbagh-main-market",
      display_name: "Kankarbagh Main Market",
      city_area: "Kankarbagh, Patna",
      aliases: ["kankarbagh", "kankar bagh", "kankarbagh mkt"],
      created_at: "2026-12-01T09:00:00+05:30",
    },
    {
      hub_id: "bailey-road-chowk",
      display_name: "Bailey Road Chowk",
      city_area: "Bailey Road, Patna",
      aliases: ["bailey road", "bailey road chowk"],
      created_at: "2026-12-01T09:30:00+05:30",
    },
    {
      hub_id: "danapur-bazaar",
      display_name: "Danapur Bazaar",
      city_area: "Danapur, Patna",
      aliases: ["danapur", "danapur bazaar"],
      created_at: "2026-12-01T10:00:00+05:30",
    },
    {
      hub_id: "phulwari-sharif-haat",
      display_name: "Phulwari Sharif Haat",
      city_area: "Phulwari Sharif, Patna",
      aliases: ["phulwari sharif", "phulwari sharif haat"],
      created_at: "2026-12-01T10:30:00+05:30",
    },
  ];

  it("normalizes Kankarbagh Main Market", () => {
    expect(normalizeHubId("Kankarbagh Main Market")).toBe("kankarbagh-main-market");
  });

  it("matches kankar bagh mkt and Kankarbagh", () => {
    const r1 = findSimilarHubs("kankar bagh mkt", hubs);
    expect(r1.map((h) => h.display_name).sort()).toEqual(["Kankarbagh Main Market"]);

    const r2 = findSimilarHubs("Kankarbagh", hubs);
    expect(r2.map((h) => h.display_name).sort()).toEqual(["Kankarbagh Main Market"]);
  });

  it("returns empty for unrelated Patna Junction South", () => {
    const r = findSimilarHubs("Patna Junction South", hubs);
    expect(r).toEqual([]);
  });

  it("resolves Devanagari hub aliases and preserves unknown Devanagari input", () => {
    expect(normalizeHubId("कंकरबाग")).toBe("kankarbagh");
    expect(normalizeHubId("दानापुर")).toBe("danapur");
    expect(normalizeHubId("फुलवारी")).toBe("phulwari");
    expect(normalizeHubId("बेली रोड")).toBe("bailey-road");
    expect(normalizeHubId("अज्ञात चौक")).not.toBe("");
    expect(normalizeHubId("अज्ञात चौक")).toContain("अज्ञात");

    expect(findSimilarHubs("कंकरबाग", hubs)[0]?.display_name).toBe(
      "Kankarbagh Main Market",
    );
    expect(findSimilarHubs("दानापुर", hubs)[0]?.display_name).toBe("Danapur Bazaar");
    expect(findSimilarHubs("फुलवारी", hubs)[0]?.display_name).toBe(
      "Phulwari Sharif Haat",
    );
    expect(findSimilarHubs("बेली रोड", hubs)[0]?.display_name).toBe(
      "Bailey Road Chowk",
    );
  });
});

describe("getFreshnessStatus", () => {
  const base = "2026-12-17T10:00:00+05:30";

  it("<= 24h is confirmed_recent", () => {
    const now = new Date("2026-12-17T12:00:00+05:30");
    const s = getFreshnessStatus(base, now);
    expect(s.state).toBe("confirmed_recent");
    expect(s.hours_since_confirmed).toBeCloseTo(2, 0);
  });

  it("> 24h is unconfirmed_stale", () => {
    const now = new Date("2026-12-18T12:00:00+05:30");
    const s = getFreshnessStatus(base, now);
    expect(s.state).toBe("unconfirmed_stale");
  });

  it("custom threshold overrides work", () => {
    const now = new Date("2026-12-17T15:00:00+05:30");
    const s = getFreshnessStatus(base, now, 4);
    expect(s.state).toBe("unconfirmed_stale");
  });
});

describe("buildDemoSeed", () => {
  it("builds a valid demo seed with all edge cases", () => {
    const { hubs, workers, raceDemoTarget } = buildDemoSeed("2026-12-17");

    expect(hubs).toHaveLength(4);
    expect(workers).toHaveLength(12);

    const zeroHold = workers.filter((w) => w.slot_hold_amount_inr === 0);
    expect(zeroHold.length).toBeGreaterThanOrEqual(2);

    const raju = workers.filter((w) => w.name === "Raju Electrician");
    expect(raju.length).toBe(2);
    expect(new Set(raju.map((w) => w.hub_id)).size).toBe(2);

    const stale = workers.filter(
      (w) => getFreshnessStatus(w.last_confirmed_at, new Date("2026-12-17T12:00:00+05:30")).state === "unconfirmed_stale",
    );
    expect(stale.length).toBe(2);

    const backup = workers.find(
      (w) =>
        w.worker_id !== raceDemoTarget.worker_id &&
        w.hub_id === raceDemoTarget.hub_id &&
        w.category === "electrician" &&
        w.status === "active",
    );
    expect(backup).toBeDefined();
    expect(raceDemoTarget.category).toBe("electrician");
  });

  it("populates matching Patna geo metadata on all 4 hubs and 12 workers", () => {
    const { hubs, workers } = buildDemoSeed("2026-12-17");

    expect(hubs).toHaveLength(4);
    expect(workers).toHaveLength(12);
    expect(hubs.map((h) => h.hub_id)).toEqual([
      "kankarbagh-main-market",
      "bailey-road-chowk",
      "danapur-bazaar",
      "phulwari-sharif-haat",
    ]);

    for (const hub of hubs) {
      expect(hub.state_code).toBe("BR");
      expect(hub.state_name).toBe("Bihar");
      expect(hub.district_id).toBe("patna");
      expect(hub.district_name).toBe("Patna");
      expect(hub.geo_pk).toBe("BR#patna");
    }

    for (const worker of workers) {
      expect(worker.state_code).toBe("BR");
      expect(worker.district_id).toBe("patna");
      expect(worker.geo_pk).toBe("BR#patna");
    }
  });
});
