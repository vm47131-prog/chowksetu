import { z } from "zod";
import { normalizeIndianMobile } from "./mobile";
import {
  buildGeoPk,
  buildSlotKey,
  computeBookingBreakdown,
  DEFAULT_DISTRICT_ID,
  DEFAULT_DISTRICT_NAME,
  DEFAULT_STATE_CODE,
  DEFAULT_STATE_NAME,
  resolveHubGeo,
  SlotLockSchema,
  WorkerProfileSchema,
  type HoldStatus,
  type MarketHub,
  type SlotLock,
  type WorkerProfile,
  type WorkerStatus,
} from "./schemas";
import { getFreshnessStatus } from "./freshness";
import { findSimilarHubs, normalizeHubId } from "./hub-normalizer";
import { isSlotLockActive } from "./slot-lock";
import type { AuditEvent, ChowkSetuRepository } from "./repo/types";

const IndianMobileSchema = z.string().transform((input, ctx) => {
  const result = normalizeIndianMobile(input);
  if (!result.ok) {
    ctx.addIssue({ code: "custom", message: result.error });
    return z.NEVER;
  }
  return result.mobile;
});

const BookingInputSchema = z.object({
  hub_id: z.string().min(1),
  worker_id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot_time: z.string().regex(/^\d{2}:\d{2}$/),
  customer_name: z.string().min(1),
  mobile: IndianMobileSchema,
  idempotency_key: z.string().min(1),
});

type BookInput = z.infer<typeof BookingInputSchema>;

export type BackupEntry = {
  worker: WorkerProfile;
  freshness: ReturnType<typeof getFreshnessStatus>;
  breakdown: ReturnType<typeof computeBookingBreakdown>;
};

export type AlternativeOption = {
  kind: "same_worker_next_day" | "backup_worker";
  worker: WorkerProfile;
  freshness: ReturnType<typeof getFreshnessStatus>;
  breakdown: ReturnType<typeof computeBookingBreakdown>;
  date: string;
  slot_time: string;
};

type BookResultConfirmed = {
  status: "confirmed";
  booking: SlotLock;
  breakdown: ReturnType<typeof computeBookingBreakdown>;
  worker_freshness: ReturnType<typeof getFreshnessStatus>;
};
type BookResultIdempotent = {
  status: "idempotent_replay";
  booking: SlotLock;
  breakdown: ReturnType<typeof computeBookingBreakdown>;
};
type BookResultConflict = {
  status: "slot_conflict";
  reason: string;
  existing_created_at: string | null;
  existing_hold_status: string | null;
  backup_workers: BackupEntry[];
  next_day_alternative?: AlternativeOption | null;
  alternatives?: AlternativeOption[];
};
type BookResultRejected = {
  status: "invalid_slot" | "worker_not_found" | "worker_unavailable";
  reason: string;
  existing_created_at: string | null;
  existing_hold_status: string | null;
  backup_workers: BackupEntry[];
  next_day_alternative?: AlternativeOption | null;
  alternatives?: AlternativeOption[];
};
export type BookResult =
  | BookResultConfirmed
  | BookResultIdempotent
  | BookResultConflict
  | BookResultRejected;

export function getNowIST(now?: Date): {
  date: string;
  minutes: number;
  iso: string;
} {
  const reference = now ?? new Date();
  const istMs = reference.getTime() + 5 * 60 * 60 * 1000 + 30 * 60 * 1000;
  const ist = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`,
    minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
    iso: ist.toISOString(),
  };
}

export function addMinutesISO(iso: string, minutes: number): string {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() + minutes);
  return d.toISOString();
}

export function isLockActive(lock: SlotLock, nowIso: string): boolean {
  return isSlotLockActive(lock, Date.parse(nowIso));
}

function slotMinutes(slotTime: string): number {
  const [hh, mm] = slotTime.split(":").map(Number);
  return hh * 60 + mm;
}

export async function findBackupWorkers(
  repo: ChowkSetuRepository,
  params: {
    hub_id: string;
    category: WorkerProfile["category"];
    date: string;
    slot_time: string;
    exclude_worker_id: string;
    now?: Date;
  },
): Promise<BackupEntry[]> {
  const referenceDate = params.now ?? new Date();
  const now = getNowIST(referenceDate);
  const workers = await repo.listWorkersByHub(params.hub_id);

  const eligible: WorkerProfile[] = [];
  for (const w of workers) {
    if (w.worker_id === params.exclude_worker_id) continue;
    if (w.category !== params.category) continue;
    if (w.status !== "active") continue;
    if (w.unavailable_dates?.includes(params.date)) continue;
    if (!w.available_dates.includes(params.date)) continue;
    if (!w.available_slots.includes(params.slot_time)) continue;
    const existing = await repo.getSlotLock(
      buildSlotKey(w.worker_id, params.date, params.slot_time),
    );
    if (isSlotLockActive(existing, Date.parse(now.iso))) continue;
    eligible.push(w);
  }

  const entries: BackupEntry[] = await Promise.all(
    eligible.map(async (w) => {
      const freshness = getFreshnessStatus(w.last_confirmed_at, referenceDate);
      const breakdown = computeBookingBreakdown(
        w.appointment_fee_inr,
        w.slot_hold_amount_inr,
      );
      return { worker: w, freshness, breakdown };
    }),
  );

  entries.sort((a, b) => {
    const aRecent = a.freshness.state === "confirmed_recent";
    const bRecent = b.freshness.state === "confirmed_recent";
    if (aRecent && !bRecent) return -1;
    if (!aRecent && bRecent) return 1;
    const ra = a.worker.rating ?? 0;
    const rb = b.worker.rating ?? 0;
    if (rb !== ra) return rb - ra;
    if (a.worker.appointment_fee_inr !== b.worker.appointment_fee_inr)
      return a.worker.appointment_fee_inr - b.worker.appointment_fee_inr;
    return a.worker.worker_id.localeCompare(b.worker.worker_id);
  });

  return entries;
}

function addDaysIST(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export async function findNextDayAlternative(
  repo: ChowkSetuRepository,
  worker: WorkerProfile,
  date: string,
  slot_time: string,
  now?: Date,
): Promise<AlternativeOption | null> {
  if (worker.status !== "active") return null;
  const nextDate = addDaysIST(date, 1);
  if (worker.unavailable_dates?.includes(nextDate)) return null;
  if (!worker.available_dates.includes(nextDate)) return null;

  const reference = now ?? new Date();
  const nowIST = getNowIST(reference);
  const orderedSlots = worker.available_slots.includes(slot_time)
    ? [slot_time, ...worker.available_slots.filter((s) => s !== slot_time)]
    : worker.available_slots;

  for (const st of orderedSlots) {
    if (nextDate < nowIST.date) continue;
    if (nextDate === nowIST.date && slotMinutes(st) <= nowIST.minutes) continue;
    const existing = await repo.getSlotLock(
      buildSlotKey(worker.worker_id, nextDate, st),
    );
    if (isSlotLockActive(existing, Date.parse(nowIST.iso))) continue;
    const freshness = getFreshnessStatus(worker.last_confirmed_at, reference);
    const breakdown = computeBookingBreakdown(
      worker.appointment_fee_inr,
      worker.slot_hold_amount_inr,
    );
    return {
      kind: "same_worker_next_day",
      worker,
      freshness,
      breakdown,
      date: nextDate,
      slot_time: st,
    };
  }
  return null;
}

export function buildAlternativeOptions(
  backups: BackupEntry[],
  nextDay: AlternativeOption | null,
  date: string,
  slot_time: string,
): AlternativeOption[] {
  const backupAlts: AlternativeOption[] = backups.map((b) => ({
    kind: "backup_worker",
    worker: b.worker,
    freshness: b.freshness,
    breakdown: b.breakdown,
    date,
    slot_time,
  }));
  return nextDay ? [nextDay, ...backupAlts] : backupAlts;
}

async function rejectWithAlternatives(
  repo: ChowkSetuRepository,
  status: "invalid_slot" | "worker_unavailable",
  reason: string,
  worker: WorkerProfile,
  hub_id: string,
  date: string,
  slot_time: string,
  referenceDate: Date,
): Promise<BookResultRejected> {
  const backups = await findBackupWorkers(repo, {
    hub_id,
    category: worker.category,
    date,
    slot_time,
    exclude_worker_id: worker.worker_id,
    now: referenceDate,
  });
  const next_day_alternative = await findNextDayAlternative(
    repo,
    worker,
    date,
    slot_time,
    referenceDate,
  );
  return {
    status,
    reason,
    existing_created_at: null,
    existing_hold_status: null,
    backup_workers: backups,
    next_day_alternative,
    alternatives: buildAlternativeOptions(backups, next_day_alternative, date, slot_time),
  };
}

export async function bookWorkerSlot(
  repo: ChowkSetuRepository,
  input: BookInput,
  options?: { now?: Date },
): Promise<BookResult> {
  const referenceDate = options?.now ?? new Date();
  const now = getNowIST(referenceDate);
  const parsed = BookingInputSchema.parse(input);

  const today = now.date;
  const slotMin = slotMinutes(parsed.slot_time);
  if (
    parsed.date < today ||
    (parsed.date === today && slotMin <= now.minutes)
  ) {
    return {
      status: "invalid_slot",
      reason: "requested date or slot is in the past (IST)",
      existing_created_at: null,
      existing_hold_status: null,
      backup_workers: [],
    };
  }

  const worker = await repo.getWorker(parsed.hub_id, parsed.worker_id);
  if (!worker) {
    return {
      status: "worker_not_found",
      reason: "worker_not_found",
      existing_created_at: null,
      existing_hold_status: null,
      backup_workers: [],
    };
  }

  if (worker.unavailable_dates?.includes(parsed.date)) {
    return rejectWithAlternatives(
      repo,
      "worker_unavailable",
      "worker_unavailable_on_date",
      worker,
      parsed.hub_id,
      parsed.date,
      parsed.slot_time,
      referenceDate,
    );
  }

  if (worker.status !== "active") {
    return rejectWithAlternatives(
      repo,
      "worker_unavailable",
      "worker_unavailable",
      worker,
      parsed.hub_id,
      parsed.date,
      parsed.slot_time,
      referenceDate,
    );
  }

  if (
    !worker.available_dates.includes(parsed.date) ||
    !worker.available_slots.includes(parsed.slot_time)
  ) {
    return rejectWithAlternatives(
      repo,
      "invalid_slot",
      "slot not in worker schedule",
      worker,
      parsed.hub_id,
      parsed.date,
      parsed.slot_time,
      referenceDate,
    );
  }

  const breakdown = computeBookingBreakdown(
    worker.appointment_fee_inr,
    worker.slot_hold_amount_inr,
  );

  const lock: SlotLock = {
    slot_key: buildSlotKey(parsed.worker_id, parsed.date, parsed.slot_time),
    booking_id: `bk_${crypto.randomUUID().replace(/-/g, "")}`,
    worker_id: parsed.worker_id,
    hub_id: parsed.hub_id,
    date: parsed.date,
    slot_time: parsed.slot_time,
    customer_name: parsed.customer_name,
    mobile: parsed.mobile,
    appointment_fee_inr: breakdown.appointment_fee_inr,
    slot_hold_amount_inr: breakdown.slot_hold_amount_inr,
    balance_on_visit_inr: breakdown.balance_on_visit_inr,
    idempotency_key: parsed.idempotency_key,
    hold_status: "simulated_hold_confirmed",
    created_at: now.iso,
    expires_at: addMinutesISO(now.iso, 30),
  };
  SlotLockSchema.parse(lock);

  const worker_freshness = getFreshnessStatus(
    worker.last_confirmed_at,
    referenceDate,
  );

  const result = await repo.putSlotLockAtomic(lock, Date.parse(now.iso));

  if (result.inserted) {
    await repo.appendAuditEvent({
      audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
      event_type: "slot_confirmed",
      hub_id: parsed.hub_id,
      worker_id: parsed.worker_id,
      slot_key: lock.slot_key,
      booking_id: lock.booking_id,
      summary: "slot_confirmed",
      details: {
        appointment_fee_inr: lock.appointment_fee_inr,
        slot_hold_amount_inr: lock.slot_hold_amount_inr,
      },
      created_at: now.iso,
    });
    return { status: "confirmed", booking: lock, breakdown, worker_freshness };
  }

  const existing = await repo.getSlotLock(lock.slot_key);
  if (
    existing &&
    existing.idempotency_key === parsed.idempotency_key &&
    isSlotLockActive(existing, Date.parse(now.iso))
  ) {
    await repo.appendAuditEvent({
      audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
      event_type: "idempotent_replay",
      hub_id: parsed.hub_id,
      worker_id: parsed.worker_id,
      slot_key: lock.slot_key,
      booking_id: existing.booking_id,
      summary: "idempotent_replay",
      details: { booking_id: existing.booking_id },
      created_at: now.iso,
    });
    const replayBreakdown = computeBookingBreakdown(
      existing.appointment_fee_inr,
      existing.slot_hold_amount_inr,
    );
    return { status: "idempotent_replay", booking: existing, breakdown: replayBreakdown };
  }

  const backups = await findBackupWorkers(repo, {
    hub_id: parsed.hub_id,
    category: worker.category,
    date: parsed.date,
    slot_time: parsed.slot_time,
    exclude_worker_id: parsed.worker_id,
    now: referenceDate,
  });
  const next_day_alternative = await findNextDayAlternative(
    repo,
    worker,
    parsed.date,
    parsed.slot_time,
    referenceDate,
  );
  await repo.appendAuditEvent({
    audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
    event_type: "slot_conflict",
    hub_id: parsed.hub_id,
    worker_id: parsed.worker_id,
    slot_key: lock.slot_key,
    booking_id: lock.booking_id,
    summary: "slot_conflict",
    details: {
      existing_created_at: existing?.created_at ?? null,
      existing_hold_status: existing?.hold_status ?? null,
    },
    created_at: now.iso,
  });
  return {
    status: "slot_conflict",
    reason: "slot_conflict",
    existing_created_at: existing?.created_at ?? null,
    existing_hold_status: existing?.hold_status ?? null,
    backup_workers: backups,
    next_day_alternative,
    alternatives: buildAlternativeOptions(backups, next_day_alternative, parsed.date, parsed.slot_time),
  };
}

export async function markWorkerUnavailableAndRipple(
  repo: ChowkSetuRepository,
  params: { hub_id: string; worker_id: string; reason?: string },
  options?: { now?: Date },
): Promise<{
  worker: WorkerProfile;
  affected_bookings: Array<{
    slot_key: string;
    booking_id: string;
    backup_workers: BackupEntry[];
  }>;
}> {
  const referenceDate = options?.now ?? new Date();
  const now = getNowIST(referenceDate);

  await repo.updateWorkerStatus(
    params.hub_id,
    params.worker_id,
    "unavailable_fog_illness",
    now.iso,
  );
  const worker = await repo.getWorker(params.hub_id, params.worker_id);
  if (!worker) {
    throw new Error(`worker_not_found: ${params.worker_id}`);
  }

  const locks = await repo.listSlotLocksByWorker(params.worker_id);
  const affected: Array<{
    slot_key: string;
    booking_id: string;
    backup_workers: BackupEntry[];
  }> = [];

  for (const lock of locks) {
    if (!isSlotLockActive(lock, Date.parse(now.iso))) continue;
    await repo.updateSlotLockStatus(lock.slot_key, "cancelled_by_worker");
    const backups = await findBackupWorkers(repo, {
      hub_id: params.hub_id,
      category: worker.category,
      date: lock.date,
      slot_time: lock.slot_time,
      exclude_worker_id: params.worker_id,
      now: referenceDate,
    });
    affected.push({
      slot_key: lock.slot_key,
      booking_id: lock.booking_id,
      backup_workers: backups,
    });
  }

  await repo.appendAuditEvent({
    audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
    event_type: "worker_unavailable_ripple",
    hub_id: params.hub_id,
    worker_id: params.worker_id,
    summary: "worker_unavailable_ripple",
    details: {
      reason: params.reason ?? null,
      affected_count: affected.length,
    },
    created_at: now.iso,
  });

  return { worker, affected_bookings: affected };
}

export async function registerWorkerWithHubCheck(
  repo: ChowkSetuRepository,
  params: {
    hub_name: string;
    city_area?: string;
    confirm_new_hub?: boolean;
    state_code?: string;
    state_name?: string;
    district_id?: string;
    district_name?: string;
    worker: Omit<WorkerProfile, "hub_id"> & { hub_id?: string };
  },
): Promise<{
  status: "registered" | "similar_hub_found";
  hub?: MarketHub;
  worker?: WorkerProfile;
  normalized_hub_id?: string;
  suggestions?: string[];
}> {
  const requestedHubId = normalizeHubId(params.hub_name);
  const state_code = (params.state_code?.trim() || DEFAULT_STATE_CODE).toUpperCase();
  const district_id =
    (params.district_id ? normalizeHubId(params.district_id) : "") ||
    DEFAULT_DISTRICT_ID;
  const state_name =
    params.state_name?.trim() ||
    (state_code === DEFAULT_STATE_CODE ? DEFAULT_STATE_NAME : state_code);
  const district_name =
    params.district_name?.trim() ||
    (district_id === DEFAULT_DISTRICT_ID ? DEFAULT_DISTRICT_NAME : district_id);

  const allHubs = await repo.listHubs();
  const slugHub =
    allHubs.find((hub) => hub.hub_id === requestedHubId) ??
    (await repo.getHub(requestedHubId));

  const existingHub =
    slugHub &&
    resolveHubGeo(slugHub).district_id.toLowerCase() === district_id.toLowerCase()
      ? slugHub
      : null;

  if (!existingHub && !params.confirm_new_hub) {
    const similar = findSimilarHubs(params.hub_name, allHubs, {
      district_id,
    });
    if (similar.length > 0) {
      return {
        status: "similar_hub_found",
        normalized_hub_id: requestedHubId,
        suggestions: similar.map((h) => h.display_name),
      };
    }
  }

  let hub: MarketHub;
  if (!existingHub) {
    let hub_id = requestedHubId;
    if (allHubs.some((candidate) => candidate.hub_id === hub_id)) {
      const districtScopedBase = `${requestedHubId}-${district_id}`;
      hub_id = districtScopedBase;
      let suffix = 2;
      while (allHubs.some((candidate) => candidate.hub_id === hub_id)) {
        hub_id = `${districtScopedBase}-${suffix}`;
        suffix += 1;
      }
    }

    hub = {
      hub_id,
      display_name: params.hub_name,
      city_area: params.city_area ?? "",
      aliases: [requestedHubId],
      state_code,
      state_name,
      district_id,
      district_name,
      geo_pk: buildGeoPk(state_code, district_id),
      created_at: getNowIST().iso,
    };
    await repo.putHub(hub);
    await repo.appendAuditEvent({
      audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
      event_type: "hub_created",
      hub_id: hub.hub_id,
      summary: "hub_created",
      details: { display_name: params.hub_name },
      created_at: hub.created_at,
    });
  } else {
    hub = existingHub;
  }

  const hubGeo = resolveHubGeo(hub);
  const worker: WorkerProfile = WorkerProfileSchema.parse({
    ...params.worker,
    hub_id: hub.hub_id,
    worker_id: params.worker.worker_id,
    status: (params.worker.status ?? "active") as WorkerStatus,
    state_code: hubGeo.state_code,
    district_id: hubGeo.district_id,
    geo_pk: hubGeo.geo_pk,
  });
  await repo.putWorker(worker);
  await repo.appendAuditEvent({
    audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
    event_type: "worker_registered",
    hub_id: hub.hub_id,
    worker_id: worker.worker_id,
    summary: "worker_registered",
    details: { name: worker.name, category: worker.category },
    created_at: getNowIST().iso,
  });

  return { status: "registered", hub, worker };
}

export type LookupBookingResult =
  | { status: "found"; booking: SlotLock }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "invalid_mobile"; reason: string };

export async function getBookingById(
  repo: ChowkSetuRepository,
  bookingId: string,
  mobile: string,
): Promise<LookupBookingResult> {
  const normalizedMobile = normalizeIndianMobile(mobile);
  if (!normalizedMobile.ok) {
    return { status: "invalid_mobile", reason: normalizedMobile.error };
  }

  const lock = await repo.getSlotLockByBookingId(bookingId);
  if (!lock) return { status: "not_found" };
  const storedMobile = normalizeIndianMobile(lock.mobile);
  if (!storedMobile.ok || storedMobile.mobile !== normalizedMobile.mobile) {
    return { status: "forbidden" };
  }
  return { status: "found", booking: lock };
}

export type CancelBookingResult =
  | { status: "cancelled"; booking: SlotLock }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "invalid_mobile"; reason: string }
  | { status: "already_cancelled" };

export async function cancelBooking(
  repo: ChowkSetuRepository,
  params: { booking_id: string; mobile: string; reason?: string },
  options?: { now?: Date },
): Promise<CancelBookingResult> {
  const referenceDate = options?.now ?? new Date();
  const now = getNowIST(referenceDate);

  const lookup = await getBookingById(repo, params.booking_id, params.mobile);
  if (lookup.status !== "found") return lookup;
  const lock = lookup.booking;
  if (!isLockActive(lock, now.iso)) {
    return { status: "already_cancelled" };
  }

  await repo.updateSlotLock(lock.slot_key, {
    hold_status: "cancelled_by_customer",
    cancelled_at: now.iso,
    cancelled_reason: params.reason ?? "cancelled_by_customer",
  });

  await repo.appendAuditEvent({
    audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
    event_type: "booking_cancelled",
    hub_id: lock.hub_id,
    worker_id: lock.worker_id,
    slot_key: lock.slot_key,
    booking_id: lock.booking_id,
    summary: "booking_cancelled",
    details: {
      reason: params.reason ?? null,
      customer_name: lock.customer_name,
      mobile: lock.mobile,
    },
    created_at: now.iso,
  });

  const updated = await repo.getSlotLock(lock.slot_key);
  return { status: "cancelled", booking: updated ?? lock };
}

export type RescheduleBookingResult =
  | { status: "rescheduled"; booking: SlotLock }
  | { status: "slot_conflict"; reason: string; existing_created_at: string | null; backup_workers: BackupEntry[]; next_day_alternative?: AlternativeOption | null; alternatives?: AlternativeOption[] }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "invalid_mobile"; reason: string }
  | { status: "already_cancelled" }
  | { status: "invalid_slot"; reason: string };

export async function rescheduleBooking(
  repo: ChowkSetuRepository,
  params: { booking_id: string; mobile: string; date: string; slot_time: string },
  options?: { now?: Date },
): Promise<RescheduleBookingResult> {
  const referenceDate = options?.now ?? new Date();
  const now = getNowIST(referenceDate);

  const lookup = await getBookingById(repo, params.booking_id, params.mobile);
  if (lookup.status !== "found") return lookup;
  const oldLock = lookup.booking;
  if (!isLockActive(oldLock, now.iso)) {
    return { status: "already_cancelled" };
  }

  const worker = await repo.getWorker(oldLock.hub_id, oldLock.worker_id);
  if (!worker) return { status: "not_found" };

  if (
    params.date < now.date ||
    (params.date === now.date && slotMinutes(params.slot_time) <= now.minutes)
  ) {
    return { status: "invalid_slot", reason: "requested date or slot is in the past (IST)" };
  }

  if (
    worker.unavailable_dates?.includes(params.date) ||
    worker.status !== "active" ||
    !worker.available_dates.includes(params.date) ||
    !worker.available_slots.includes(params.slot_time)
  ) {
    return { status: "invalid_slot", reason: "worker not available for the requested date/slot" };
  }

  const newSlotKey = buildSlotKey(worker.worker_id, params.date, params.slot_time);
  const newLock: SlotLock = {
    slot_key: newSlotKey,
    booking_id: `bk_${crypto.randomUUID().replace(/-/g, "")}`,
    worker_id: worker.worker_id,
    hub_id: oldLock.hub_id,
    date: params.date,
    slot_time: params.slot_time,
    customer_name: oldLock.customer_name,
    mobile: oldLock.mobile,
    appointment_fee_inr: oldLock.appointment_fee_inr,
    slot_hold_amount_inr: oldLock.slot_hold_amount_inr,
    balance_on_visit_inr: oldLock.balance_on_visit_inr,
    idempotency_key: oldLock.idempotency_key,
    hold_status: "simulated_hold_confirmed",
    created_at: now.iso,
    expires_at: addMinutesISO(now.iso, 30),
    rescheduled_from_booking_id: oldLock.booking_id,
  };
  SlotLockSchema.parse(newLock);

  const insertResult = await repo.putSlotLockAtomic(newLock, Date.parse(now.iso));
  if (!insertResult.inserted) {
    const existing = await repo.getSlotLock(newSlotKey);
    const backups = await findBackupWorkers(repo, {
      hub_id: oldLock.hub_id,
      category: worker.category,
      date: params.date,
      slot_time: params.slot_time,
      exclude_worker_id: worker.worker_id,
      now: referenceDate,
    });
    const next_day_alternative = await findNextDayAlternative(
      repo,
      worker,
      params.date,
      params.slot_time,
      referenceDate,
    );
    return {
      status: "slot_conflict",
      reason: "slot_conflict",
      existing_created_at: existing?.created_at ?? null,
      backup_workers: backups,
      next_day_alternative,
      alternatives: buildAlternativeOptions(backups, next_day_alternative, params.date, params.slot_time),
    };
  }

  await repo.updateSlotLock(oldLock.slot_key, {
    hold_status: "cancelled_by_customer",
    cancelled_at: now.iso,
    cancelled_reason: "rescheduled",
  });

  await repo.appendAuditEvent({
    audit_id: `audit_${crypto.randomUUID().replace(/-/g, "")}`,
    event_type: "booking_rescheduled",
    hub_id: oldLock.hub_id,
    worker_id: oldLock.worker_id,
    slot_key: newSlotKey,
    booking_id: newLock.booking_id,
    summary: "booking_rescheduled",
    details: {
      rescheduled_from_booking_id: oldLock.booking_id,
      old_date: oldLock.date,
      old_slot_time: oldLock.slot_time,
      new_date: params.date,
      new_slot_time: params.slot_time,
    },
    created_at: now.iso,
  });

  const created = await repo.getSlotLock(newSlotKey);
  return { status: "rescheduled", booking: created ?? newLock };
}
