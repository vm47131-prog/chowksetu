import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getServerRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import { normalizeHubId } from "@/lib/hub-normalizer";
import { WorkerCategorySchema } from "@/lib/schemas";
import { getFreshnessStatus } from "@/lib/freshness";
import { computeBookingBreakdown, resolveWorkerGeo } from "@/lib/schemas";
import { getNowIST, registerWorkerWithHubCheck } from "@/lib/booking-service";
import { isSlotLockActive } from "@/lib/slot-lock";
import { getEnv } from "@/lib/env";
import { checkRateLimit, getClientIp, isAdminRequest, rateLimitResponse } from "@/lib/security";
import type { WorkerProfile } from "@/lib/schemas";

const WorkerInputSchema = z.object({
  name: z.string().min(1),
  contact: z.string().min(1),
  category: WorkerCategorySchema,
  skills: z.array(z.string()).default([]),
  seasonal_tags: z.array(z.string()).default([]),
  experience_years: z.number().int().nonnegative(),
  appointment_fee_inr: z.number().int().nonnegative(),
  slot_hold_amount_inr: z.number().int().nonnegative().default(0),
  rating: z.number().min(0).max(5).optional(),
  available_dates: z.array(z.string()).default([]),
  available_slots: z.array(z.string()).default([]),
  profile_photo_url: z.string().url().optional(),
  work_photo_urls: z.array(z.string().url()).default([]),
}).strict();

const RegisterBodySchema = z.object({
  hub_name: z.string().min(1),
  city_area: z.string().optional(),
  confirm_new_hub: z.boolean().optional(),
  state_code: z.string().min(1).optional(),
  state_name: z.string().min(1).optional(),
  district_id: z.string().min(1).optional(),
  district_name: z.string().min(1).optional(),
  worker: WorkerInputSchema,
}).strict();

async function enrichWorkers(
  repo: { listHubs: () => Promise<any[]>; listSlotLocksByWorker: (id: string) => Promise<any[]> },
  workers: any[],
): Promise<any[]> {
  const hubs = await repo.listHubs();
  const hubMap = new Map(hubs.map((h) => [h.hub_id, h.display_name]));
  const nowIST = new Date();
  const lockNowMs = Date.parse(getNowIST().iso);

  return Promise.all(
    workers.map(async (w) => {
      const freshness = getFreshnessStatus(
        w.last_confirmed_at,
        nowIST,
        getEnv().STALE_THRESHOLD_HOURS,
      );
      const breakdown = computeBookingBreakdown(
        w.appointment_fee_inr,
        w.slot_hold_amount_inr,
      );
      const locks = await repo.listSlotLocksByWorker(w.worker_id);
      const locked_slots = locks
        .filter((l: any) => isSlotLockActive(l, lockNowMs))
        .map((l: any) => ({
          date: l.date,
          slot_time: l.slot_time,
          slot_key: l.slot_key,
        }));
      return {
        ...w,
        hub_display_name: hubMap.get(w.hub_id) ?? "",
        freshness,
        breakdown,
        locked_slots,
      };
    }),
  );
}

export async function GET(req: Request) {
  try {
    const { repo } = await getServerRepo();
    const { searchParams } = new URL(req.url);
    const hub_id = searchParams.get("hub_id") || undefined;
    const category = searchParams.get("category") || undefined;
    const state = searchParams.get("state")?.trim().toLowerCase() || undefined;
    const district = searchParams.get("district")?.trim().toLowerCase() || undefined;

    let workers = hub_id
      ? await repo.listWorkersByHub(hub_id)
      : await repo.listAllWorkers();

    if (category) {
      workers = workers.filter((w: WorkerProfile) => w.category === category);
    }

    if (state || district) {
      const hubs = await repo.listHubs();
      const hubMap = new Map(hubs.map((h) => [h.hub_id, h]));
      workers = workers.filter((w: WorkerProfile) => {
        const geo = resolveWorkerGeo(w, hubMap.get(w.hub_id));
        if (
          state &&
          geo.state_code.toLowerCase() !== state &&
          geo.state_name.toLowerCase() !== state
        ) {
          return false;
        }
        if (
          district &&
          geo.district_id.toLowerCase() !== district &&
          geo.district_name.toLowerCase() !== district
        ) {
          return false;
        }
        return true;
      });
    }

    const enriched = await enrichWorkers(repo, workers);

    if (!isAdminRequest(req)) {
      enriched.forEach((w: any) => {
        delete w.contact;
      });
    }

    enriched.sort((a: any, b: any) => {
      if (a.status === "active" && b.status !== "active") return -1;
      if (a.status !== "active" && b.status === "active") return 1;
      if (a.freshness.state === "confirmed_recent" && b.freshness.state !== "confirmed_recent")
        return -1;
      if (a.freshness.state !== "confirmed_recent" && b.freshness.state === "confirmed_recent")
        return 1;
      const ra = a.rating ?? 0;
      const rb = b.rating ?? 0;
      if (rb !== ra) return rb - ra;
      if (a.appointment_fee_inr !== b.appointment_fee_inr)
        return a.appointment_fee_inr - b.appointment_fee_inr;
      return a.worker_id.localeCompare(b.worker_id);
    });

    return NextResponse.json({ workers: enriched });
  } catch (err) {
    return getServerRepoConfigError(err);
  }
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 10, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo } = await getServerRepo();
    const body = await req.json();
    const parsed = RegisterBodySchema.parse(body);

    const hub_id = normalizeHubId(parsed.hub_name);
    const worker_id = `W-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const last_confirmed_at = new Date().toISOString();

    const result = await registerWorkerWithHubCheck(repo, {
      hub_name: parsed.hub_name,
      city_area: parsed.city_area,
      confirm_new_hub: parsed.confirm_new_hub,
      state_code: parsed.state_code,
      state_name: parsed.state_name,
      district_id: parsed.district_id,
      district_name: parsed.district_name,
      worker: {
        ...parsed.worker,
        worker_id,
        hub_id,
        last_confirmed_at,
        status: "active",
      } as WorkerProfile & { hub_id?: string },
    });

    if (result.status === "similar_hub_found") {
      return NextResponse.json(
        {
          status: "similar_hub_found",
          normalized_hub_id: result.normalized_hub_id,
          suggestions: result.suggestions,
        },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { status: "registered", hub: result.hub, worker: result.worker },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: err.issues },
        { status: 400 },
      );
    }
    return getServerRepoConfigError(err);
  }
}
