import { z } from "zod";
import { tool } from "@strands-agents/sdk";
import { buildSlotKey, computeBookingBreakdown, type MarketHub, type SlotLock, type WorkerProfile, type WorkerStatus } from "../lib/schemas";
import { getFreshnessStatus, type FreshnessStatus } from "../lib/freshness";
import { findSimilarHubs, normalizeHubId } from "../lib/hub-normalizer";
import { normalizeIndianMobile } from "../lib/mobile";
import { isSlotLockActive } from "../lib/slot-lock";
import { getNowIST, findBackupWorkers, bookWorkerSlot, findNextDayAlternative, buildAlternativeOptions, cancelBooking, rescheduleBooking, getBookingById, type AlternativeOption, type BackupEntry, type BookResult } from "../lib/booking-service";
import { getEnv } from "../lib/env";
import type { ChowkSetuRepository } from "../lib/repo/types";
import { startSpan, type TraceSpan } from "../lib/observability/trace";
import {
  createWorkerTools,
  propose_worker_registration,
  confirm_worker_registration,
  set_worker_availability,
} from "./tools/worker-tools";

export type AgentMode = "customer" | "worker";

export type BookingBreakdown = ReturnType<typeof computeBookingBreakdown>;

export type ToolTraceItem = {
  tool: string;
  status: string;
  summary: string;
};

export type WorkerCardData = {
  worker_id: string;
  name: string;
  category: WorkerProfile["category"];
  appointment_fee_inr: number;
  slot_hold_amount_inr: number;
  freshness: FreshnessStatus;
  breakdown: BookingBreakdown;
  open_slots_by_date: Record<string, string[]>;
};

export type DisambiguationCandidate = {
  worker_id: string;
  name: string;
  hub_id: string;
  hub_display_name: string;
  category: WorkerProfile["category"];
  appointment_fee_inr: number;
  slot_hold_amount_inr: number;
  freshness: FreshnessStatus;
};

export type QuickReplyOption = {
  label: string;
  message: string;
};

export type WorkerRegistrationDraft = {
  name: string;
  category: WorkerProfile["category"];
  hub_name: string;
  city_area?: string;
  state_code: string;
  state_name: string;
  district_id: string;
  district_name: string;
  appointment_fee_inr: number;
  slot_hold_amount_inr: number;
  contact_masked: string;
  available_dates: string[];
  available_slots: string[];
};

export type AgentUiCard =
  | { type: "worker_list"; hub: MarketHub; workers: WorkerCardData[] }
  | { type: "hub_choices"; query: string; candidates: MarketHub[] }
  | { type: "worker_disambiguation"; query: string; candidates: DisambiguationCandidate[] }
  | { type: "booking_preview"; worker: WorkerProfile; hub: MarketHub; date: string; slot_time: string; breakdown: BookingBreakdown; freshness: FreshnessStatus; simulated_payment_note: string; customer_name?: string; mobile?: string }
  | { type: "booking_confirmed"; booking: SlotLock; breakdown: BookingBreakdown; is_replay: boolean }
  | { type: "booking_cancelled"; booking: SlotLock; cancelled_at: string | null; cancelled_reason: string | null }
  | { type: "booking_rescheduled"; old_booking: SlotLock; new_booking: SlotLock; rescheduled_from_booking_id: string }
  | { type: "slot_conflict"; slot_key: string; reason: string; existing_created_at: string | null; backup_workers: Array<{ worker: WorkerProfile; freshness: FreshnessStatus; breakdown: BookingBreakdown }>; next_day_alternative?: AlternativeOption | null; alternatives?: AlternativeOption[] }
  | { type: "worker_unavailable"; worker_id: string; worker_name: string; hub_id: string; date: string; slot_time: string; reason: string; next_day_alternative?: AlternativeOption | null; alternatives?: AlternativeOption[] }
  | { type: "worker_registration_preview"; draft: WorkerRegistrationDraft; normalized_hub_id: string; similar_hubs: string[]; requires_confirmation: true; prompt: string; quick_replies?: QuickReplyOption[] }
  | { type: "worker_registered"; worker: WorkerProfile; hub: MarketHub }
  | { type: "worker_availability_preview"; worker_id: string; worker_name: string; hub_id: string; hub_name: string; current_status: WorkerStatus; target_status: WorkerStatus; affected_active_bookings: number; affected_bookings_count?: number; requires_confirmation: true; message: string; quick_replies?: QuickReplyOption[] }
  | { type: "worker_availability_updated"; worker: WorkerProfile; hub: MarketHub; previous_status: WorkerStatus; status: WorkerStatus; affected_bookings: Array<{ slot_key: string; booking_id: string; backup_workers?: BackupEntry[] }>; affected_active_bookings: number; message: string };

export type AgentTurnCollector = {
  tool_trace: ToolTraceItem[];
  ui_cards: AgentUiCard[];
};

export type AgentToolDeps = {
  repo: ChowkSetuRepository;
  now?: Date;
  collector: AgentTurnCollector;
  sessionMobile?: string | null;
  traceParent?: TraceSpan;
  mode?: AgentMode;
};

export function instrumentToolCallback<TInput, TResult>(
  toolName: string,
  deps: AgentToolDeps,
  callback: (input: TInput) => Promise<TResult> | TResult,
): (input: TInput) => Promise<TResult> {
  return async (input: TInput): Promise<TResult> => {
    const startedAt = Date.now();
    const span = startSpan(
      `tool.${toolName}`,
      { "tool.name": toolName },
      deps.traceParent,
    );
    const traceItemsBefore = deps.collector.tool_trace.length;
    const cardsBefore = deps.collector.ui_cards.length;

    try {
      const result = await callback(input);
      const traceItemsAfter = deps.collector.tool_trace.length;
      const lastTrace =
        traceItemsAfter > traceItemsBefore
          ? deps.collector.tool_trace[traceItemsAfter - 1]
          : undefined;
      span.setAttributes({
        "tool.status": lastTrace?.status ?? "unknown",
        "tool.duration_ms": Date.now() - startedAt,
        "tool.trace_items_added": traceItemsAfter - traceItemsBefore,
        "tool.ui_cards_added": deps.collector.ui_cards.length - cardsBefore,
      });
      span.end();
      return result;
    } catch (error) {
      span.setAttributes({
        "tool.duration_ms": Date.now() - startedAt,
      });
      span.fail(error);
      span.end();
      throw error;
    }
  };
}

function validateToolMobile(
  toolName: string,
  mobile: string,
  collector: AgentTurnCollector,
) {
  const result = normalizeIndianMobile(mobile);
  if (!result.ok) {
    collector.tool_trace.push({
      tool: toolName,
      status: "invalid_mobile",
      summary: result.error,
    });
  }
  return result;
}

function resolveToolOwnerMobile(
  toolName: string,
  suppliedMobile: string | undefined,
  deps: AgentToolDeps,
): { ok: true; mobile: string } | { ok: false; status: string; reason: string } {
  const { collector, sessionMobile } = deps;
  if (sessionMobile) {
    if (suppliedMobile !== undefined) {
      const normalized = normalizeIndianMobile(suppliedMobile);
      if (!normalized.ok || normalized.mobile !== sessionMobile) {
        const reason = "Provided mobile does not match the authenticated session.";
        collector.tool_trace.push({
          tool: toolName,
          status: "ownership_mismatch",
          summary: reason,
        });
        return { ok: false, status: "ownership_mismatch", reason };
      }
    }
    return { ok: true, mobile: sessionMobile };
  }

  if (suppliedMobile === undefined) {
    const reason = "A mobile number is required to verify booking ownership.";
    collector.tool_trace.push({
      tool: toolName,
      status: "invalid_mobile",
      summary: reason,
    });
    return { ok: false, status: "invalid_mobile", reason };
  }

  const normalized = validateToolMobile(toolName, suppliedMobile, collector);
  if (!normalized.ok) {
    return { ok: false, status: "invalid_mobile", reason: normalized.error };
  }
  return { ok: true, mobile: normalized.mobile };
}

export type HubResolution =
  | { kind: "matched"; hub: MarketHub }
  | { kind: "ambiguous"; candidates: MarketHub[] }
  | { kind: "not_found" };

export function addDaysIST(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function toMinutes(slotTime: string): number {
  const [hh, mm] = slotTime.split(":").map(Number);
  return hh * 60 + mm;
}

export function resolveHubQuery(query: string, hubs: MarketHub[]): HubResolution {
  const normalizedQuery = normalizeHubId(query);

  const exactHubId = hubs.find((h) => h.hub_id === normalizedQuery);
  if (exactHubId) return { kind: "matched", hub: exactHubId };

  const exactAlias = hubs.find((h) =>
    h.aliases.some((a) => normalizeHubId(a) === normalizedQuery) ||
    normalizeHubId(h.display_name) === normalizedQuery
  );
  if (exactAlias) return { kind: "matched", hub: exactAlias };

  const similar = findSimilarHubs(query, hubs);
  if (similar.length === 0) return { kind: "not_found" };
  if (similar.length === 1) return { kind: "matched", hub: similar[0] };
  return { kind: "ambiguous", candidates: similar };
}

async function computeOpenSlots(
  repo: ChowkSetuRepository,
  workerId: string,
  availableDates: string[],
  availableSlots: string[],
  nowIST: { date: string; minutes: number; iso: string }
): Promise<Record<string, string[]>> {
  const datesToCompute = availableDates;
  const openSlots: Record<string, string[]> = {};

  for (const d of datesToCompute) {
    const slotPromises = availableSlots.map(async (slot) => {
      if (d < nowIST.date) return null as string | null;
      if (d === nowIST.date && toMinutes(slot) <= nowIST.minutes) return null as string | null;
      const existing = await repo.getSlotLock(buildSlotKey(workerId, d, slot));
      if (isSlotLockActive(existing, Date.parse(nowIST.iso))) return null as string | null;
      return slot;
    });
    const results = await Promise.all(slotPromises);
    openSlots[d] = results.filter((s): s is string => s !== null);
  }

  return openSlots;
}

export async function search_workers_by_hub(
  input: { hub_query: string; category?: string; date?: string; seasonal_tag?: string },
  deps: AgentToolDeps
) {
  const { repo, now, collector } = deps;
  const { hub_query, category, date, seasonal_tag } = input;

  const hubs = await repo.listHubs();
  const resolution = resolveHubQuery(hub_query, hubs);

  if (resolution.kind === "ambiguous") {
    collector.ui_cards.push({ type: "hub_choices", query: hub_query, candidates: resolution.candidates });
    collector.tool_trace.push({ tool: "search_workers_by_hub", status: "ambiguous_hub", summary: `Multiple hubs match "${hub_query}"` });
    return { status: "ambiguous_hub", candidates: resolution.candidates };
  }

  if (resolution.kind === "not_found") {
    collector.tool_trace.push({ tool: "search_workers_by_hub", status: "hub_not_found", summary: `No hub matches "${hub_query}"` });
    return { status: "hub_not_found", available_hubs: hubs };
  }

  const hub = resolution.hub;
  const nowIST = getNowIST(now);
  const workers = await repo.listWorkersByHub(hub.hub_id);

  const excludedUnavailableWorkers: Array<{ worker_id: string; name: string; category: string; appointment_fee_inr: number }> = [];
  let filtered = workers.filter((w) => {
    if (w.status === "unavailable_fog_illness") return false;
    if (date && w.unavailable_dates?.includes(date)) {
      excludedUnavailableWorkers.push({
        worker_id: w.worker_id,
        name: w.name,
        category: w.category,
        appointment_fee_inr: w.appointment_fee_inr,
      });
      return false;
    }
    return true;
  });
  if (category) filtered = filtered.filter((w) => w.category === category);
  if (seasonal_tag) {
    const tag = seasonal_tag.toLowerCase();
    filtered = filtered.filter((w) =>
      w.seasonal_tags.some((t) => t.toLowerCase().includes(tag)) ||
      w.skills.some((s) => s.toLowerCase().includes(tag))
    );
  }

  filtered.sort((a, b) => {
    const fa = getFreshnessStatus(a.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
    const fb = getFreshnessStatus(b.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
    if (fa.state === "confirmed_recent" && fb.state !== "confirmed_recent") return -1;
    if (fa.state !== "confirmed_recent" && fb.state === "confirmed_recent") return 1;
    const ra = a.rating ?? 0;
    const rb = b.rating ?? 0;
    if (rb !== ra) return rb - ra;
    if (a.appointment_fee_inr !== b.appointment_fee_inr) return a.appointment_fee_inr - b.appointment_fee_inr;
    return a.worker_id.localeCompare(b.worker_id);
  });

  const datesToCompute = date ? [date] : [nowIST.date, addDaysIST(nowIST.date, 1)];

  const workersWithCards: WorkerCardData[] = await Promise.all(
    filtered.map(async (w) => {
      const freshness = getFreshnessStatus(w.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
      const breakdown = computeBookingBreakdown(w.appointment_fee_inr, w.slot_hold_amount_inr);
      const open_slots_by_date = await computeOpenSlots(repo, w.worker_id, w.available_dates, w.available_slots, nowIST);
      const filteredSlots: Record<string, string[]> = {};
      for (const d of datesToCompute) {
        if (open_slots_by_date[d]) filteredSlots[d] = open_slots_by_date[d];
      }
      return {
        worker_id: w.worker_id,
        name: w.name,
        category: w.category,
        appointment_fee_inr: w.appointment_fee_inr,
        slot_hold_amount_inr: w.slot_hold_amount_inr,
        freshness,
        breakdown,
        open_slots_by_date: filteredSlots,
      };
    })
  );

  collector.ui_cards.push({ type: "worker_list", hub, workers: workersWithCards });
  collector.tool_trace.push({ tool: "search_workers_by_hub", status: "success", summary: `Found ${workersWithCards.length} workers at ${hub.display_name}` });

  return {
    status: "success",
    hub,
    workers: workersWithCards,
    excluded_unavailable_workers: excludedUnavailableWorkers,
  };
}

export type GetWorkerDetailsResult =
  | {
      status: "success";
      worker: WorkerProfile;
      hub: MarketHub;
      freshness: FreshnessStatus;
      breakdown: BookingBreakdown;
      status_label: string;
    }
  | { status: "not_found" }
  | { status: "ambiguous_worker"; candidates: DisambiguationCandidate[] }
  | {
      status: "worker_unavailable";
      reason: string;
      worker: WorkerProfile;
      hub: MarketHub;
      next_day_alternative: AlternativeOption | null;
      backup_workers: BackupEntry[];
      alternatives: AlternativeOption[];
    };

export async function get_worker_details(
  input: { worker_id_or_name: string; hub_id?: string; date?: string; slot?: string },
  deps: AgentToolDeps
): Promise<GetWorkerDetailsResult> {
  const { repo, now, collector } = deps;
  const { worker_id_or_name, hub_id, date, slot } = input;

  const hubs = await repo.listHubs();
  const hubResolution = hub_id ? resolveHubQuery(hub_id, hubs) : null;
  const resolvedHubId =
    hub_id === undefined
      ? undefined
      : hubResolution?.kind === "matched"
        ? hubResolution.hub.hub_id
        : hub_id;
  const workers = resolvedHubId
    ? await repo.listWorkersByHub(resolvedHubId)
    : await repo.listAllWorkers();

  const query = worker_id_or_name.trim();

  const exactIdMatch = workers.filter((w) => w.worker_id.toLowerCase() === query.toLowerCase());

  if (exactIdMatch.length > 0) {
    const w = exactIdMatch[0];
    const hub = hubs.find((h) => h.hub_id === w.hub_id)!;
    if (date) {
      const unavailable =
        w.unavailable_dates?.includes(date) ||
        w.status !== "active" ||
        !w.available_dates?.includes(date);
      if (unavailable) {
        return workerUnavailableCard(repo, w, hub, date, slot, now, collector);
      }
    }
    const freshness = getFreshnessStatus(w.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
    const breakdown = computeBookingBreakdown(w.appointment_fee_inr, w.slot_hold_amount_inr);
    const status_label = w.status === "active" ? "available" : "unavailable";
    collector.tool_trace.push({ tool: "get_worker_details", status: "success", summary: `Found worker ${w.name} (${w.worker_id})` });
    return { status: "success", worker: w, hub, freshness, breakdown, status_label };
  }

  const queryTokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const strictNameMatches = workers.filter((w) =>
    queryTokens.every((token) => w.name.toLowerCase().includes(token))
  );

  let nameMatches = strictNameMatches;
  if (nameMatches.length === 0 && queryTokens.length > 0) {
    const categoryAliases: Record<string, string> = {
      electrician: "electrician",
      plumber: "plumber",
      carpenter: "carpenter",
      painter: "painter",
      labour: "labour_helper",
      labourer: "labour_helper",
      labour_helper: "labour_helper",
      helper: "labour_helper",
    };
    const [firstNameToken, ...restTokens] = queryTokens;
    const categoryHint = restTokens
      .map((token) => categoryAliases[token])
      .find((category): category is string => Boolean(category));

    nameMatches = workers.filter((w) => {
      const workerTokens = w.name.toLowerCase().split(/\s+/).filter(Boolean);
      const workerFirstName = workerTokens[0] ?? "";
      const firstNameMatches =
        workerFirstName === firstNameToken ||
        workerFirstName.startsWith(firstNameToken) ||
        firstNameToken.startsWith(workerFirstName);
      if (!firstNameMatches) return false;
      if (!categoryHint) return true;
      return w.category === categoryHint || workerTokens.includes(categoryHint);
    });
  }

  if (nameMatches.length === 0) {
    collector.tool_trace.push({ tool: "get_worker_details", status: "not_found", summary: `No worker matches "${worker_id_or_name}"` });
    return { status: "not_found" };
  }

  if (nameMatches.length > 1) {
    const candidates: DisambiguationCandidate[] = await Promise.all(
      nameMatches.map(async (w) => {
        const hub = hubs.find((h) => h.hub_id === w.hub_id)!;
        const freshness = getFreshnessStatus(w.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
        return {
          worker_id: w.worker_id,
          name: w.name,
          hub_id: w.hub_id,
          hub_display_name: hub.display_name,
          category: w.category,
          appointment_fee_inr: w.appointment_fee_inr,
          slot_hold_amount_inr: w.slot_hold_amount_inr,
          freshness,
        };
      })
    );
    collector.ui_cards.push({ type: "worker_disambiguation", query: worker_id_or_name, candidates });
    collector.tool_trace.push({ tool: "get_worker_details", status: "ambiguous_worker", summary: `${nameMatches.length} workers match "${worker_id_or_name}"` });
    return { status: "ambiguous_worker", candidates };
  }

  const w = nameMatches[0];
  const hub = hubs.find((h) => h.hub_id === w.hub_id)!;
  if (date) {
    const unavailable =
      w.unavailable_dates?.includes(date) ||
      w.status !== "active" ||
      !w.available_dates?.includes(date);
    if (unavailable) {
      return workerUnavailableCard(repo, w, hub, date, slot, now, collector);
    }
  }
  const freshness = getFreshnessStatus(w.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
  const breakdown = computeBookingBreakdown(w.appointment_fee_inr, w.slot_hold_amount_inr);
  const status_label = w.status === "active" ? "available" : "unavailable";
  collector.tool_trace.push({ tool: "get_worker_details", status: "success", summary: `Found worker ${w.name} (${w.worker_id})` });
  return { status: "success", worker: w, hub, freshness, breakdown, status_label };
}

async function workerUnavailableCard(
  repo: ChowkSetuRepository,
  worker: WorkerProfile,
  hub: MarketHub,
  date: string,
  slot: string | undefined,
  now: Date | undefined,
  collector: AgentTurnCollector,
): Promise<Extract<GetWorkerDetailsResult, { status: "worker_unavailable" }>> {
  const slotTime = slot ?? (worker.available_slots[0] ?? "19:00");
  const backups = await findBackupWorkers(repo, {
    hub_id: worker.hub_id,
    category: worker.category,
    date,
    slot_time: slotTime,
    exclude_worker_id: worker.worker_id,
    now,
  });
  const next_day_alternative = await findNextDayAlternative(repo, worker, date, slotTime, now);
  const alternatives = buildAlternativeOptions(backups, next_day_alternative, date, slotTime);
  let reason: string;
  if (worker.unavailable_dates?.includes(date)) {
    reason = "worker_unavailable_on_date";
  } else if (worker.status !== "active") {
    reason = "worker_unavailable";
  } else {
    reason = "not_scheduled_on_date";
  }
  collector.ui_cards.push({
    type: "worker_unavailable",
    worker_id: worker.worker_id,
    worker_name: worker.name,
    hub_id: worker.hub_id,
    date,
    slot_time: slotTime,
    reason,
    next_day_alternative,
    alternatives,
  });
  collector.tool_trace.push({ tool: "get_worker_details", status: "worker_unavailable", summary: `Worker ${worker.name} unavailable on ${date}; ${alternatives.length} alternative(s)` });

  return {
    status: "worker_unavailable",
    reason,
    worker,
    hub,
    next_day_alternative,
    backup_workers: backups,
    alternatives,
  };
}

export async function propose_booking_hold(
  input: { worker_id: string; hub_id: string; date: string; slot_time: string; customer_name?: string; mobile?: string },
  deps: AgentToolDeps
) {
  const { repo, now, collector } = deps;
  const { worker_id, hub_id, date, slot_time, customer_name, mobile } = input;
  let normalizedMobile = mobile;
  if (mobile !== undefined || deps.sessionMobile) {
    const ownerResult = resolveToolOwnerMobile("propose_booking_hold", mobile, deps);
    if (!ownerResult.ok) {
      return { status: ownerResult.status, reason: ownerResult.reason };
    }
    normalizedMobile = ownerResult.mobile;
  }

  const nowIST = getNowIST(now);

  const worker = await repo.getWorker(hub_id, worker_id);
  if (!worker) {
    collector.tool_trace.push({ tool: "propose_booking_hold", status: "worker_not_found", summary: `Worker ${worker_id} not found in hub ${hub_id}` });
    return { status: "worker_not_found", reason: "worker_not_found" };
  }

  const unavailableOnDate = (worker.unavailable_dates ?? []).includes(date);
  if (worker.status !== "active" || unavailableOnDate) {
    const backups = await findBackupWorkers(repo, {
      hub_id,
      category: worker.category,
      date,
      slot_time,
      exclude_worker_id: worker_id,
      now,
    });
    const next_day_alternative = await findNextDayAlternative(repo, worker, date, slot_time, now);
    const alternatives = buildAlternativeOptions(backups, next_day_alternative, date, slot_time);
    collector.ui_cards.push({
      type: "worker_unavailable",
      worker_id,
      worker_name: worker.name,
      hub_id,
      date,
      slot_time,
      reason: unavailableOnDate ? "worker_unavailable_on_date" : "worker_unavailable",
      next_day_alternative,
      alternatives,
    });
    collector.tool_trace.push({ tool: "propose_booking_hold", status: "worker_unavailable", summary: `Worker ${worker.name} unavailable; ${alternatives.length} alternative(s)` });
    return { status: "worker_unavailable", reason: unavailableOnDate ? "worker_unavailable_on_date" : "worker_unavailable", backup_workers: backups, next_day_alternative, alternatives };
  }

  if (!worker.available_dates.includes(date) || !worker.available_slots.includes(slot_time)) {
    const backups = await findBackupWorkers(repo, {
      hub_id,
      category: worker.category,
      date,
      slot_time,
      exclude_worker_id: worker_id,
      now,
    });
    const next_day_alternative = await findNextDayAlternative(repo, worker, date, slot_time, now);
    const alternatives = buildAlternativeOptions(backups, next_day_alternative, date, slot_time);
    collector.ui_cards.push({
      type: "worker_unavailable",
      worker_id,
      worker_name: worker.name,
      hub_id,
      date,
      slot_time,
      reason: "slot not in worker schedule",
      next_day_alternative,
      alternatives,
    });
    collector.tool_trace.push({ tool: "propose_booking_hold", status: "invalid_slot", summary: `Slot ${date} ${slot_time} not in worker schedule; ${alternatives.length} alternative(s)` });
    return { status: "invalid_slot", reason: "slot not in worker schedule", backup_workers: backups, next_day_alternative, alternatives };
  }

  if (date < nowIST.date || (date === nowIST.date && toMinutes(slot_time) <= nowIST.minutes)) {
    collector.tool_trace.push({ tool: "propose_booking_hold", status: "invalid_slot", summary: "Requested slot is in the past (IST)" });
    return { status: "invalid_slot", reason: "requested date or slot is in the past (IST)" };
  }

  const existing = await repo.getSlotLock(buildSlotKey(worker_id, date, slot_time));
  if (existing && isSlotLockActive(existing, Date.parse(nowIST.iso))) {
    const backups = await findBackupWorkers(repo, {
      hub_id,
      category: worker.category,
      date,
      slot_time,
      exclude_worker_id: worker_id,
      now,
    });
    const next_day_alternative = await findNextDayAlternative(repo, worker, date, slot_time, now);
    const alternatives = buildAlternativeOptions(backups, next_day_alternative, date, slot_time);
    collector.ui_cards.push({
      type: "slot_conflict",
      slot_key: buildSlotKey(worker_id, date, slot_time),
      reason: "slot_conflict",
      existing_created_at: existing.created_at,
      backup_workers: backups,
      next_day_alternative,
      alternatives,
    });
    collector.tool_trace.push({ tool: "propose_booking_hold", status: "slot_conflict", summary: "Slot already locked; alternatives provided" });
    return { status: "slot_conflict", reason: "slot_conflict", existing_created_at: existing.created_at, backup_workers: backups, next_day_alternative, alternatives };
  }

  const breakdown = computeBookingBreakdown(worker.appointment_fee_inr, worker.slot_hold_amount_inr);
  const freshness = getFreshnessStatus(worker.last_confirmed_at, now, getEnv().STALE_THRESHOLD_HOURS);
  const note = worker.slot_hold_amount_inr === 0
    ? "Simulated slot-hold only — no real money charged; pay full on visit."
    : "Simulated slot-hold only — no real money charged; balance payable on visit.";
  collector.ui_cards.push({
    type: "booking_preview",
    worker,
    hub: { hub_id, display_name: hub_id, city_area: "", aliases: [], created_at: "" },
    date,
    slot_time,
    breakdown,
    freshness,
    simulated_payment_note: note,
    customer_name,
    mobile: normalizedMobile,
  });
  collector.tool_trace.push({ tool: "propose_booking_hold", status: "preview_ready", summary: `Preview ready for ${worker.name} at ${date} ${slot_time}` });

  return {
    status: "preview_ready",
    worker,
    hub: { hub_id, display_name: hub_id, city_area: "", aliases: [], created_at: "" },
    date,
    slot_time,
    breakdown,
    freshness,
    requires_confirmation: true,
    simulated_payment_note: note,
  };
}

export async function book_worker_slot(
  input: { worker_id: string; hub_id: string; date: string; slot_time: string; customer_name: string; mobile?: string; idempotency_key: string; explicit_confirmed: boolean },
  deps: AgentToolDeps
): Promise<BookResult | { status: "confirmation_required"; reason: string; existing_created_at: string | null; existing_hold_status: string | null; backup_workers: [] } | { status: "invalid_mobile"; reason: string } | { status: "ownership_mismatch"; reason: string }> {
  const { repo, now, collector } = deps;
  const { worker_id, hub_id, date, slot_time, customer_name, mobile, idempotency_key, explicit_confirmed } = input;

  if (explicit_confirmed !== true) {
    collector.tool_trace.push({ tool: "book_worker_slot", status: "confirmation_required", summary: "Explicit customer confirmation required" });
    return { status: "confirmation_required", reason: "Explicit customer confirmation is required before locking a slot.", existing_created_at: null, existing_hold_status: null, backup_workers: [] };
  }

  const ownerResult = resolveToolOwnerMobile("book_worker_slot", mobile, deps);
  if (!ownerResult.ok) {
    return {
      status: ownerResult.status as
        | "ownership_mismatch"
        | "invalid_mobile",
      reason: ownerResult.reason,
    };
  }
  const normalizedMobile = ownerResult.mobile;

  const result = await bookWorkerSlot(repo, {
    hub_id,
    worker_id,
    date,
    slot_time,
    customer_name,
    mobile: normalizedMobile,
    idempotency_key,
  }, { now });

  if (result.status === "confirmed" || result.status === "idempotent_replay") {
    const confirmed = result as Extract<BookResult, { status: "confirmed" | "idempotent_replay" }>;
    collector.ui_cards.push({
      type: "booking_confirmed",
      booking: confirmed.booking,
      breakdown: confirmed.breakdown,
      is_replay: confirmed.status === "idempotent_replay",
    });
    collector.tool_trace.push({ tool: "book_worker_slot", status: result.status, summary: `Slot ${result.status} for ${customer_name}` });
    return result;
  }

  if (result.status === "slot_conflict") {
    const conflict = result as Extract<BookResult, { status: "slot_conflict" }>;
    collector.ui_cards.push({
      type: "slot_conflict",
      slot_key: buildSlotKey(worker_id, date, slot_time),
      reason: conflict.reason,
      existing_created_at: conflict.existing_created_at,
      backup_workers: conflict.backup_workers,
      next_day_alternative: conflict.next_day_alternative ?? null,
      alternatives: conflict.alternatives ?? [],
    });
    collector.tool_trace.push({ tool: "book_worker_slot", status: "slot_conflict", summary: `Slot conflict; ${conflict.alternatives?.length ?? conflict.backup_workers.length} alternative(s)` });
    return result;
  }

  const rejected = result as Extract<BookResult, { status: "worker_unavailable" | "invalid_slot" | "worker_not_found" }>;
  const worker = await repo.getWorker(hub_id, worker_id);
  collector.ui_cards.push({
    type: "worker_unavailable",
    worker_id,
    worker_name: worker?.name ?? worker_id,
    hub_id,
    date,
    slot_time,
    reason: rejected.reason,
    next_day_alternative: rejected.next_day_alternative ?? null,
    alternatives: rejected.alternatives ?? [],
  });
  collector.tool_trace.push({ tool: "book_worker_slot", status: rejected.status, summary: `Booking rejected: ${rejected.reason}; ${rejected.alternatives?.length ?? 0} alternative(s)` });
  return result;
}

export async function lookup_booking(
  input: { booking_id: string; mobile?: string },
  deps: AgentToolDeps
) {
  const { repo, collector } = deps;
  const { booking_id, mobile } = input;

  const owner = resolveToolOwnerMobile("lookup_booking", mobile, deps);
  if (!owner.ok) {
    return { status: owner.status, booking_id, reason: owner.reason };
  }

  const result = await getBookingById(repo, booking_id, owner.mobile);
  if (result.status === "invalid_mobile") {
    collector.tool_trace.push({
      tool: "lookup_booking",
      status: result.status,
      summary: result.reason,
    });
    return { status: result.status, booking_id, reason: result.reason };
  }
  if (result.status === "not_found") {
    collector.tool_trace.push({ tool: "lookup_booking", status: "not_found", summary: `Booking ${booking_id} not found` });
    return { status: "not_found", booking_id };
  }
  if (result.status === "forbidden") {
    collector.tool_trace.push({ tool: "lookup_booking", status: "forbidden", summary: `Mobile mismatch for booking ${booking_id}` });
    return { status: "forbidden", booking_id };
  }
  const booking = result.booking;
  collector.tool_trace.push({ tool: "lookup_booking", status: "found", summary: `Found booking ${booking_id}` });
  return { status: "found", booking_id, booking };
}

export async function list_my_bookings(deps: AgentToolDeps) {
  const { repo, collector, sessionMobile } = deps;
  if (!sessionMobile) {
    collector.tool_trace.push({
      tool: "list_my_bookings",
      status: "auth_required",
      summary: "Login is required to list bookings",
    });
    return {
      ok: false as const,
      error: "auth_required",
      message: "Please log in to view your bookings.",
    };
  }

  const normalizedOwner = normalizeIndianMobile(sessionMobile);
  if (!normalizedOwner.ok) {
    collector.tool_trace.push({
      tool: "list_my_bookings",
      status: "invalid_session",
      summary: "Authenticated session mobile is invalid",
    });
    return {
      ok: false as const,
      error: "invalid_session",
      message: "Your login session is invalid. Please log in again.",
    };
  }

  const matchingLocks = (await repo.listSlotLocksByMobile(normalizedOwner.mobile))
    .filter((lock) => {
      const owner = normalizeIndianMobile(lock.mobile);
      if (!owner.ok || owner.mobile !== normalizedOwner.mobile) return false;
      return isSlotLockActive(lock, Date.now());
    });
  const latestByBookingId = new Map<string, SlotLock>();
  for (const lock of matchingLocks) {
    const existing = latestByBookingId.get(lock.booking_id);
    if (!existing || Date.parse(lock.created_at) > Date.parse(existing.created_at)) {
      latestByBookingId.set(lock.booking_id, lock);
    }
  }
  const sortedLocks = [...latestByBookingId.values()].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  const [workers, hubs] = await Promise.all([
    Promise.all(
      [...new Set(sortedLocks.map((lock) => `${lock.hub_id}#${lock.worker_id}`))]
        .map(async (key) => {
          const [hubId, workerId] = key.split("#");
          return [key, await repo.getWorker(hubId, workerId)] as const;
        }),
    ),
    Promise.all(
      [...new Set(sortedLocks.map((lock) => lock.hub_id))]
        .map(async (hubId) => [hubId, await repo.getHub(hubId)] as const),
    ),
  ]);
  const workerNames = new Map(workers);
  const hubNames = new Map(hubs);
  const bookings = sortedLocks.map((lock) => ({
    booking_id: lock.booking_id,
    worker_name: workerNames.get(`${lock.hub_id}#${lock.worker_id}`)?.name ?? lock.worker_id,
    date: lock.date,
    time_slot: lock.slot_time,
    hub_name: hubNames.get(lock.hub_id)?.display_name ?? lock.hub_id,
    fee: lock.appointment_fee_inr,
    slot_hold_amount_inr: lock.slot_hold_amount_inr,
    balance_on_visit_inr: lock.balance_on_visit_inr,
    hold_status: lock.hold_status,
    is_active: isSlotLockActive(lock, Date.now()),
    created_at: lock.created_at,
    ...(lock.cancelled_at ? { cancelled_at: lock.cancelled_at } : {}),
    ...(lock.rescheduled_from_booking_id
      ? { rescheduled_from_booking_id: lock.rescheduled_from_booking_id }
      : {}),
  }));
  collector.tool_trace.push({
    tool: "list_my_bookings",
    status: "found",
    summary: `Found ${bookings.length} booking(s) for the authenticated customer`,
  });
  return { ok: true as const, bookings };
}

export async function cancel_booking(
  input: { booking_id: string; mobile?: string; reason?: string; explicit_confirmed: boolean },
  deps: AgentToolDeps
) {
  const { repo, collector } = deps;
  const { booking_id, mobile, reason, explicit_confirmed } = input;

  if (explicit_confirmed !== true) {
    collector.tool_trace.push({ tool: "cancel_booking", status: "confirmation_required", summary: "Explicit confirmation required to cancel" });
    return { status: "confirmation_required", reason: "Explicit customer confirmation is required before cancelling a booking." };
  }

  const owner = resolveToolOwnerMobile("cancel_booking", mobile, deps);
  if (!owner.ok) {
    return { status: owner.status, booking_id, reason: owner.reason };
  }

  const result = await cancelBooking(repo, {
    booking_id,
    mobile: owner.mobile,
    reason,
  });
  if (result.status === "invalid_mobile") {
    collector.tool_trace.push({
      tool: "cancel_booking",
      status: result.status,
      summary: result.reason,
    });
    return { status: result.status, booking_id, reason: result.reason };
  }
  if (result.status === "not_found") {
    collector.tool_trace.push({ tool: "cancel_booking", status: "not_found", summary: `Booking ${booking_id} not found` });
    return { status: "not_found", booking_id };
  }
  if (result.status === "forbidden") {
    collector.tool_trace.push({ tool: "cancel_booking", status: "forbidden", summary: `Mobile mismatch for booking ${booking_id}` });
    return { status: "forbidden", booking_id };
  }
  if (result.status === "already_cancelled") {
    collector.tool_trace.push({ tool: "cancel_booking", status: "already_cancelled", summary: `Booking ${booking_id} already cancelled` });
    return { status: "already_cancelled", booking_id };
  }
  const booking = result.booking;
  collector.ui_cards.push({
    type: "booking_cancelled",
    booking,
    cancelled_at: booking.cancelled_at ?? null,
    cancelled_reason: booking.cancelled_reason ?? null,
  });
  collector.tool_trace.push({ tool: "cancel_booking", status: "cancelled", summary: `Cancelled booking ${booking_id}` });
  return { status: "cancelled", booking_id, booking };
}

export async function reschedule_booking(
  input: { booking_id: string; mobile?: string; date: string; slot_time: string; explicit_confirmed: boolean },
  deps: AgentToolDeps
) {
  const { repo, collector } = deps;
  const { booking_id, mobile, date, slot_time, explicit_confirmed } = input;

  if (explicit_confirmed !== true) {
    collector.tool_trace.push({ tool: "reschedule_booking", status: "confirmation_required", summary: "Explicit confirmation required to reschedule" });
    return { status: "confirmation_required", reason: "Explicit customer confirmation is required before rescheduling a booking." };
  }

  const owner = resolveToolOwnerMobile("reschedule_booking", mobile, deps);
  if (!owner.ok) {
    return { status: owner.status, booking_id, reason: owner.reason };
  }

  const result = await rescheduleBooking(repo, {
    booking_id,
    mobile: owner.mobile,
    date,
    slot_time,
  });
  if (result.status === "invalid_mobile") {
    collector.tool_trace.push({
      tool: "reschedule_booking",
      status: result.status,
      summary: result.reason,
    });
    return { status: result.status, booking_id, reason: result.reason };
  }
  if (result.status === "not_found") {
    collector.tool_trace.push({ tool: "reschedule_booking", status: "not_found", summary: `Booking ${booking_id} not found` });
    return { status: "not_found", booking_id };
  }
  if (result.status === "forbidden") {
    collector.tool_trace.push({ tool: "reschedule_booking", status: "forbidden", summary: `Mobile mismatch for booking ${booking_id}` });
    return { status: "forbidden", booking_id };
  }
  if (result.status === "already_cancelled") {
    collector.tool_trace.push({ tool: "reschedule_booking", status: "already_cancelled", summary: `Booking ${booking_id} already cancelled` });
    return { status: "already_cancelled", booking_id };
  }
  if (result.status === "invalid_slot") {
    collector.tool_trace.push({ tool: "reschedule_booking", status: "invalid_slot", summary: `Reschedule slot invalid for booking ${booking_id}` });
    return { status: "invalid_slot", booking_id, reason: result.reason };
  }
  if (result.status === "slot_conflict") {
    collector.ui_cards.push({
      type: "slot_conflict",
      slot_key: buildSlotKey("", date, slot_time),
      reason: result.reason,
      existing_created_at: result.existing_created_at,
      backup_workers: result.backup_workers,
      next_day_alternative: result.next_day_alternative ?? null,
      alternatives: result.alternatives ?? [],
    });
    collector.tool_trace.push({ tool: "reschedule_booking", status: "slot_conflict", summary: `Reschedule conflict for booking ${booking_id}` });
    return { booking_id, ...result };
  }
  const booking = result.booking;
  const oldLock = await repo.getSlotLockByBookingId(booking_id);
  collector.ui_cards.push({
    type: "booking_rescheduled",
    old_booking: oldLock ?? booking,
    new_booking: booking,
    rescheduled_from_booking_id: booking.rescheduled_from_booking_id ?? booking_id,
  });
  collector.tool_trace.push({ tool: "reschedule_booking", status: "rescheduled", summary: `Rescheduled booking ${booking_id}` });
  return { status: "rescheduled", booking_id, booking };
}

export function createAgentTools(deps: AgentToolDeps, modeOverride?: AgentMode) {
  const mode: AgentMode = modeOverride ?? deps.mode ?? "customer";
  const searchWorkersSchema = z.object({
    hub_query: z.string().min(1),
    category: z.enum(["electrician", "plumber", "carpenter", "painter", "labour_helper"]).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    seasonal_tag: z.string().min(1).optional(),
  });

  const getWorkerDetailsSchema = z.object({
    worker_id_or_name: z.string().min(1),
    hub_id: z.string().min(1).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    slot: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  });

  const proposeBookingHoldSchema = z.object({
    worker_id: z.string().min(1),
    hub_id: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot_time: z.string().regex(/^\d{2}:\d{2}$/),
    customer_name: z.string().optional(),
    mobile: z.string().optional(),
  });

  const bookWorkerSlotSchema = z.object({
    worker_id: z.string().min(1),
    hub_id: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot_time: z.string().regex(/^\d{2}:\d{2}$/),
    customer_name: z.string().min(1),
    mobile: z.string().optional(),
    idempotency_key: z.string().min(1),
    explicit_confirmed: z.boolean(),
  });

  const lookupBookingSchema = z.object({
    booking_id: z.string().min(1),
    mobile: z.string().optional(),
  });

  const listMyBookingsSchema = z.object({});

  const cancelBookingSchema = z.object({
    booking_id: z.string().min(1),
    mobile: z.string().optional(),
    reason: z.string().optional(),
    explicit_confirmed: z.boolean(),
  });

  const rescheduleBookingSchema = z.object({
    booking_id: z.string().min(1),
    mobile: z.string().optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot_time: z.string().regex(/^\d{2}:\d{2}$/),
    explicit_confirmed: z.boolean(),
  });

  const locationTools = [
    tool({
      name: "search_workers_by_hub",
      description: "Search workers by hub query, with optional category, date, and seasonal tag filters.",
      inputSchema: searchWorkersSchema,
      callback: instrumentToolCallback("search_workers_by_hub", deps, (input) =>
        search_workers_by_hub(input, deps),
      ),
    }),
    tool({
      name: "get_worker_details",
      description: "Get details for a specific worker by ID or name.",
      inputSchema: getWorkerDetailsSchema,
      callback: instrumentToolCallback("get_worker_details", deps, (input) =>
        get_worker_details(input, deps),
      ),
    }),
  ];

  if (mode === "worker") {
    return [...locationTools, ...createWorkerTools({ ...deps, mode: "worker" })];
  }

  return [
    ...locationTools,
    tool({
      name: "propose_booking_hold",
      description: "Preview a booking hold without writing to the database.",
      inputSchema: proposeBookingHoldSchema,
      callback: instrumentToolCallback("propose_booking_hold", deps, (input) =>
        propose_booking_hold(input, deps),
      ),
    }),
    tool({
      name: "book_worker_slot",
      description: "Book a worker slot (requires explicit customer confirmation).",
      inputSchema: bookWorkerSlotSchema,
      callback: instrumentToolCallback("book_worker_slot", deps, (input) =>
        book_worker_slot(input, deps),
      ),
    }),
    tool({
      name: "lookup_booking",
      description: "Look up an existing booking by booking ID and mobile number (ownership verified).",
      inputSchema: lookupBookingSchema,
      callback: instrumentToolCallback("lookup_booking", deps, (input) =>
        lookup_booking(input, deps),
      ),
    }),
    tool({
      name: "list_my_bookings",
      description: "List bookings belonging to the authenticated session. Takes no arguments.",
      inputSchema: listMyBookingsSchema,
      callback: instrumentToolCallback("list_my_bookings", deps, () =>
        list_my_bookings(deps),
      ),
    }),
    tool({
      name: "cancel_booking",
      description: "Cancel an existing booking (requires explicit customer confirmation and matching mobile).",
      inputSchema: cancelBookingSchema,
      callback: instrumentToolCallback("cancel_booking", deps, (input) =>
        cancel_booking(input, deps),
      ),
    }),
    tool({
      name: "reschedule_booking",
      description: "Reschedule an existing booking to a new date/slot (requires explicit customer confirmation and matching mobile).",
      inputSchema: rescheduleBookingSchema,
      callback: instrumentToolCallback("reschedule_booking", deps, (input) =>
        reschedule_booking(input, deps),
      ),
    }),
  ];
}

export {
  propose_worker_registration,
  confirm_worker_registration,
  set_worker_availability,
};
