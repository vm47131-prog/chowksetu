import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (_data: unknown, _init?: { status?: number }) => ({
      status: _init?.status ?? 200,
      json: async () => _data,
      headers: new Headers(),
    }),
  },
}));

import { GET as getHubs } from "@/app/api/hubs/route";
import { GET as getWorkers, POST as postWorkers } from "@/app/api/workers/route";
import { POST as postUnavailable } from "@/app/api/workers/unavailable/route";
import { GET as getBooking, POST as postBookings } from "@/app/api/bookings/route";
import { POST as postChat } from "@/app/api/chat/route";
import { GET as getHubOps } from "@/app/api/hub/ops/route";
import { POST as postDemoReset } from "@/app/api/demo/reset/route";
import { resetMemoryDemoRepo } from "@/lib/server-repo";
import { createSessionToken } from "@/lib/auth/session";

function mkReq(
  url: string,
  method = "GET",
  body?: unknown,
  headers?: Record<string, string>,
) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(headers ?? {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function resJson(res: any) {
  return res.json();
}

function istDateOffset(days: number): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5 * 60 * 60 * 1000 + 30 * 60 * 1000);
  ist.setUTCDate(ist.getUTCDate() + days);
  return ist.toISOString().slice(0, 10);
}

const TARGET_DATE = istDateOffset(1);

describe("API Routes", () => {
  beforeEach(async () => {
    process.env.CHOWKSETU_BACKEND = "memory";
    await resetMemoryDemoRepo();
  });

  describe("GET /api/hubs", () => {
    it("returns memory backend, 4 hubs, race_demo_target", async () => {
      const res = await getHubs(mkReq("/api/hubs"));
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(data.backend_mode).toBe("memory");
      expect(data.hubs.length).toBe(4);
      const hubNames = data.hubs.map((h: any) => h.display_name);
      expect(hubNames).toContain("Kankarbagh Main Market");
      expect(hubNames).toContain("Bailey Road Chowk");
      expect(hubNames).toContain("Danapur Bazaar");
      expect(hubNames).toContain("Phulwari Sharif Haat");
      for (let i = 1; i < data.hubs.length; i++) {
        expect(
          data.hubs[i - 1].display_name <= data.hubs[i].display_name,
        ).toBe(true);
      }
      expect(data.race_demo_target).toBeDefined();
      expect(data.race_demo_target?.worker_id).toBe("W-002");
      expect(data.stale_threshold_hours).toBe(24);
    });

    it("filters by state, district, and q while preserving response shape", async () => {
      const filtered = await getHubs(mkReq("/api/hubs?state=BR&district=patna"));
      expect(filtered.status).toBe(200);
      const filteredData = await resJson(filtered);
      expect(Object.keys(filteredData).sort()).toEqual([
        "backend_mode",
        "hubs",
        "race_demo_target",
        "stale_threshold_hours",
      ]);
      expect(filteredData.hubs).toHaveLength(4);
      for (const hub of filteredData.hubs) {
        expect(hub.state_code).toBe("BR");
        expect(hub.state_name).toBe("Bihar");
        expect(hub.district_id).toBe("patna");
        expect(hub.district_name).toBe("Patna");
        expect(hub.geo_pk).toBe("BR#patna");
      }

      const hindiQuery = await getHubs(
        mkReq(`/api/hubs?q=${encodeURIComponent("कंकरबाग")}`),
      );
      const hindiData = await resJson(hindiQuery);
      expect(hindiData.hubs).toHaveLength(1);
      expect(hindiData.hubs[0].display_name).toBe("Kankarbagh Main Market");

      const empty = await getHubs(mkReq("/api/hubs?state=GJ&district=ahmedabad"));
      const emptyData = await resJson(empty);
      expect(emptyData.hubs).toEqual([]);
      expect(emptyData.backend_mode).toBe("memory");
      expect(emptyData.stale_threshold_hours).toBe(24);
      expect(emptyData).toHaveProperty("race_demo_target");
    });
  });

  describe("POST /api/workers", () => {
    it("returns 409 similar_hub_found for kankar bagh mkt", async () => {
      const res = await postWorkers(
        mkReq("/api/workers", "POST", {
          hub_name: "kankar bagh mkt",
          worker: {
            name: "Test Worker",
            contact: "+91-90000-00100",
            category: "electrician",
            experience_years: 1,
            appointment_fee_inr: 200,
            available_dates: ["2026-12-18"],
            available_slots: ["19:00"],
          },
        }),
      );
      expect(res.status).toBe(409);
      const data = await resJson(res);
      expect(data.status).toBe("similar_hub_found");
      expect(data.normalized_hub_id).toBe("kankar-bagh-mkt");
      expect(data.suggestions).toContain("Kankarbagh Main Market");
    });

    it("returns 201 registered for new hub Boring Road Crossing", async () => {
      const res = await postWorkers(
        mkReq("/api/workers", "POST", {
          hub_name: "Boring Road Crossing",
          city_area: "Boring Road, Patna",
          confirm_new_hub: true,
          worker: {
            name: "New Worker",
            contact: "+91-90000-00101",
            category: "plumber",
            experience_years: 2,
            appointment_fee_inr: 250,
            available_dates: ["2026-12-18"],
            available_slots: ["10:00"],
          },
        }),
      );
      expect(res.status).toBe(201);
      const data = await resJson(res);
      expect(data.status).toBe("registered");
      expect(data.worker?.hub_id).toBe("boring-road-crossing");
      expect(data.worker?.name).toBe("New Worker");
      expect(data.worker?.worker_id).toMatch(/^W-[A-Z0-9]{8}$/);
      expect(data.worker?.status).toBe("active");
    });

    it("allows a similar hub name in a different district", async () => {
      const res = await postWorkers(
        mkReq(
          "/api/workers",
          "POST",
          {
            hub_name: "kankar bagh mkt",
            district_id: "gaya",
            district_name: "Gaya",
            worker: {
              name: "Gaya Worker",
              contact: "+91-90000-00102",
              category: "electrician",
              experience_years: 1,
              appointment_fee_inr: 200,
              available_dates: ["2026-12-18"],
              available_slots: ["19:00"],
            },
          },
          { "x-forwarded-for": "198.51.100.20" },
        ),
      );
      expect(res.status).toBe(201);
      const data = await resJson(res);
      expect(data.status).toBe("registered");
      expect(data.hub?.district_id).toBe("gaya");
      expect(data.hub?.district_name).toBe("Gaya");
      expect(data.hub?.geo_pk).toBe("BR#gaya");
      expect(data.worker?.district_id).toBe("gaya");
      expect(data.worker?.geo_pk).toBe("BR#gaya");
    });
  });

  describe("POST /api/bookings", () => {
    it("split-screen race: exactly one 201 confirmed and one 409 slot_conflict", async () => {
      const targetDate = TARGET_DATE;
      const targetSlot = "19:00";

      const res1 = await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-002",
          date: targetDate,
          slot_time: targetSlot,
          customer_name: "Customer A",
          mobile: "+91-90000-00400",
          idempotency_key: "idem-race-a",
        }),
      );
      const res2 = await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-002",
          date: targetDate,
          slot_time: targetSlot,
          customer_name: "Customer B",
          mobile: "+91-90000-00500",
          idempotency_key: "idem-race-b",
        }),
      );

      const statuses = [res1.status, res2.status].sort();
      expect(statuses).toEqual([201, 409]);

      const confirmed =
        res1.status === 201 ? await resJson(res1) : await resJson(res2);
      const conflict =
        res1.status === 409 ? await resJson(res1) : await resJson(res2);

      expect(confirmed.status).toBe("confirmed");
      expect(conflict.status).toBe("slot_conflict");
      expect(conflict.backup_workers.length).toBeGreaterThanOrEqual(1);
      expect(conflict.backup_workers[0].worker.category).toBe("electrician");
      expect(conflict.backup_workers[0].worker.hub_id).toBe(
        "kankarbagh-main-market",
      );
    });

    it("same idempotency_key returns 200 idempotent_replay", async () => {
      const body = {
        hub_id: "kankarbagh-main-market",
        worker_id: "W-002",
        date: TARGET_DATE,
        slot_time: "19:00",
        customer_name: "Customer C",
        mobile: "+91-90000-00600",
        idempotency_key: "idem-replay-1",
      };

      const res1 = await postBookings(mkReq("/api/bookings", "POST", body));
      expect(res1.status).toBe(201);
      const data1 = await resJson(res1);
      expect(data1.status).toBe("confirmed");
      const bookingId = data1.booking.booking_id;

      const res2 = await postBookings(mkReq("/api/bookings", "POST", body));
      expect(res2.status).toBe(200);
      const data2 = await resJson(res2);
      expect(data2.status).toBe("idempotent_replay");
      expect(data2.booking.booking_id).toBe(bookingId);
    });
  });

  describe("session ownership for /api/bookings", () => {
    it("uses the authenticated mobile when omitted and rejects a different supplied mobile", async () => {
      const bookingRes = await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-002",
          date: TARGET_DATE,
          slot_time: "19:00",
          customer_name: "Session Customer",
          mobile: "9000000400",
          idempotency_key: "session-owner-booking",
        }),
      );
      expect(bookingRes.status).toBe(201);
      const bookingData = await resJson(bookingRes);
      const bookingId = bookingData.booking.booking_id;
      const sessionToken = createSessionToken("9000000400");
      const url = `http://localhost/api/bookings?booking_id=${encodeURIComponent(bookingId)}`;

      const authenticated = await getBooking(
        new Request(url, {
          headers: { cookie: `chowksetu_session=${sessionToken}` },
        }),
      );
      expect(authenticated.status).toBe(200);

      const mismatchedMobile = await getBooking(
        new Request(`${url}&mobile=9000000500`, {
          headers: { cookie: `chowksetu_session=${sessionToken}` },
        }),
      );
      expect(mismatchedMobile.status).toBe(403);
    });
  });

  describe("GET /api/workers", () => {
    it("returns enriched workers with hub_display_name, freshness, breakdown, locked_slots", async () => {
      const res = await getWorkers(mkReq("/api/workers"));
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(Array.isArray(data.workers)).toBe(true);
      expect(data.workers.length).toBeGreaterThan(0);
      const w = data.workers[0];
      expect(typeof w.hub_display_name).toBe("string");
      expect(w.hub_display_name.length).toBeGreaterThan(0);
      expect(w.freshness).toBeDefined();
      expect(typeof w.freshness.state).toBe("string");
      expect(typeof w.freshness.label).toBe("string");
      expect(w.breakdown).toBeDefined();
      expect(Array.isArray(w.locked_slots)).toBe(true);
    });

    it("booked worker's locked_slots contains the booked slot", async () => {
      const hub_id = "kankarbagh-main-market";
      const worker_id = "W-001";
      const date = TARGET_DATE;
      const slot_time = "19:00";

      const bookRes = await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id,
          worker_id,
          date,
          slot_time,
          customer_name: "Lock Test",
          mobile: "+91-90000-00100",
          idempotency_key: "idem-lock-1",
        }),
      );
      expect(bookRes.status).toBe(201);

      const res = await getWorkers(mkReq("/api/workers"));
      const data = await resJson(res);
      const w = data.workers.find((x: any) => x.worker_id === worker_id);
      expect(w).toBeDefined();
      expect(Array.isArray(w.locked_slots)).toBe(true);
      expect(
        w.locked_slots.some(
          (l: any) => l.date === date && l.slot_time === slot_time,
        ),
      ).toBe(true);
    });

    it("filters workers by state and district and keeps contact stripping intact", async () => {
      const res = await getWorkers(mkReq("/api/workers?state=BR&district=patna"));
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(data.workers).toHaveLength(12);
      for (const worker of data.workers) {
        expect(worker.state_code).toBe("BR");
        expect(worker.district_id).toBe("patna");
        expect(worker.geo_pk).toBe("BR#patna");
        expect(worker.contact).toBeUndefined();
      }

      const empty = await getWorkers(
        mkReq("/api/workers?state=GJ&district=ahmedabad"),
      );
      const emptyData = await resJson(empty);
      expect(emptyData.workers).toEqual([]);
    });
  });

  describe("POST /api/workers/unavailable", () => {
    it("cancels lock, returns whatsapp_draft with frozen fees and backup name", async () => {
      const bookRes = await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-001",
          date: TARGET_DATE,
          slot_time: "19:00",
          customer_name: "Ripple Customer",
          mobile: "+91-90000-00700",
          idempotency_key: "idem-ripple-1",
        }),
      );
      expect(bookRes.status).toBe(201);

      const res = await postUnavailable(
        mkReq("/api/workers/unavailable", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-001",
          reason: "winter fog",
          date: TARGET_DATE,
        }),
      );
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(data.worker.unavailable_dates).toContain(TARGET_DATE);
      expect(data.affected_bookings.length).toBeGreaterThanOrEqual(1);

      const ab = data.affected_bookings[0];
      expect(ab.slot_lock.hold_status).toBe("cancelled_by_worker");
      expect(ab.slot_lock.appointment_fee_inr).toBe(300);
      expect(ab.whatsapp_draft).toBeDefined();
      expect(ab.whatsapp_draft).toContain("₹300");
      expect(ab.whatsapp_draft).toContain("Raju Electrician");
      expect(ab.whatsapp_draft).toContain("Backup");
    });

    it("returns 404 for missing worker", async () => {
      const res = await postUnavailable(
        mkReq("/api/workers/unavailable", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-NONEXISTENT",
        }),
      );
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/hub/ops", () => {
    it("returns hubs, workers, bookings, cancelled_recovery, audit_events", async () => {
      const res = await getHubOps(mkReq("/api/hub/ops"));
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(data.backend_mode).toBe("memory");
      expect(data.hubs.length).toBe(4);
      expect(data.workers.length).toBe(12);
      expect(data.stale_threshold_hours).toBe(24);
      expect(Array.isArray(data.audit_events)).toBe(true);
      expect(data.audit_events.length).toBeGreaterThanOrEqual(0);
    });

    it("surfaces cancelled_recovery with whatsapp_draft after ripple", async () => {
      await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-001",
          date: TARGET_DATE,
          slot_time: "19:00",
          customer_name: "Ops Customer",
          mobile: "+91-90000-00800",
          idempotency_key: "idem-ops-1",
        }),
      );

      await postUnavailable(
        mkReq("/api/workers/unavailable", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-001",
          reason: "fog",
          date: TARGET_DATE,
        }),
      );

      const res = await getHubOps(mkReq("/api/hub/ops"));
      const data = await resJson(res);
      const cancelled = data.cancelled_recovery;
      expect(cancelled.length).toBeGreaterThanOrEqual(1);
      const cr = cancelled[0];
      expect(cr.whatsapp_draft).toBeDefined();
      expect(cr.whatsapp_draft).toContain("₹300");
      expect(cr.whatsapp_draft).toContain("Raju Electrician");
    });
  });

  describe("POST /api/chat", () => {
    it("returns 503 when GEMINI_API_KEY is not set", async () => {
      const origKey = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;

      try {
        const res = await postChat(
          mkReq("/api/chat", "POST", {
            message: "electrician chahiye",
          }),
        );
        expect(res.status).toBe(503);
        const data = await resJson(res);
        expect(data.error).toContain("GEMINI_API_KEY");
        expect(data.error).not.toContain("sk-");
        expect(data.error).not.toContain("AIza");
      } finally {
        if (origKey) process.env.GEMINI_API_KEY = origKey;
      }
    });

    it("customer mode keeps the /worker registration fast path", async () => {
      const res = await postChat(
        mkReq(
          "/api/chat",
          "POST",
          {
            message: "electrician register karna hai",
            mode: "customer",
          },
          { "x-forwarded-for": "198.51.100.41" },
        ),
      );
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(data.fast_path).toBe("worker_registration_route");
      expect(data.reply).toContain("/worker");
    });

    it("worker mode bypasses the /worker redirect fast path", async () => {
      const origEnv = {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        GROQ_API_KEY: process.env.GROQ_API_KEY,
        OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      };
      delete process.env.GEMINI_API_KEY;
      delete process.env.GROQ_API_KEY;
      delete process.env.OPENROUTER_API_KEY;

      try {
        const res = await postChat(
          mkReq(
            "/api/chat",
            "POST",
            {
              message: "electrician register karna hai",
              mode: "worker",
            },
            { "x-forwarded-for": "198.51.100.42" },
          ),
        );
        expect(res.status).toBe(503);
        const data = await resJson(res);
        expect(data.fast_path).toBeUndefined();
        expect(data.error).toContain("GEMINI_API_KEY");
      } finally {
        for (const [key, value] of Object.entries(origEnv)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  });

  describe("POST /api/demo/reset", () => {
    it("restores seeded state: 4 hubs, 12 workers, 0 bookings", async () => {
      await postBookings(
        mkReq("/api/bookings", "POST", {
          hub_id: "kankarbagh-main-market",
          worker_id: "W-001",
          date: TARGET_DATE,
          slot_time: "19:00",
          customer_name: "Reset Test",
          mobile: "+91-90000-00900",
          idempotency_key: "idem-reset-1",
        }),
      );

      const res = await postDemoReset(mkReq("/api/demo/reset", "POST"));
      expect(res.status).toBe(200);
      const data = await resJson(res);
      expect(data.backend_mode).toBe("memory");
      expect(data.hubs_count).toBe(4);
      expect(data.workers_count).toBe(12);

      const hubsRes = await getHubs(mkReq("/api/hubs"));
      const hubsData = await resJson(hubsRes);
      expect(hubsData.hubs.length).toBe(4);
    });
  });
});
