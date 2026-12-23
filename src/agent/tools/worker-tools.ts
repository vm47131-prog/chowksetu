import { z } from "zod";
import { tool } from "@strands-agents/sdk";
import {
  buildGeoPk,
  DEFAULT_DISTRICT_ID,
  DEFAULT_DISTRICT_NAME,
  DEFAULT_STATE_CODE,
  DEFAULT_STATE_NAME,
  resolveHubGeo,
  WorkerCategorySchema,
  type MarketHub,
  type WorkerProfile,
  type WorkerStatus,
} from "../../lib/schemas";
import { findSimilarHubs, normalizeHubId } from "../../lib/hub-normalizer";
import { normalizeIndianMobile } from "../../lib/mobile";
import { isSlotLockActive } from "../../lib/slot-lock";
import {
  getNowIST,
  markWorkerUnavailableAndRipple,
  registerWorkerWithHubCheck,
  type BackupEntry,
} from "../../lib/booking-service";
import { maskMobile } from "../../lib/observability/sanitize";
import {
  instrumentToolCallback,
  type AgentToolDeps,
} from "../tools";

const registrationFieldsSchema = z.object({
  name: z.string().min(1),
  category: WorkerCategorySchema,
  hub_name: z.string().min(1),
  state_code: z.string().min(1).optional(),
  state_name: z.string().min(1).optional(),
  district_id: z.string().min(1).optional(),
  district_name: z.string().min(1).optional(),
  appointment_fee_inr: z.coerce.number().int().nonnegative(),
  slot_hold_amount_inr: z.coerce.number().int().nonnegative().optional(),
  contact: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(1)).optional(),
  available_dates: z.array(z.string()).default([]),
  available_slots: z.array(z.string()).default([]),
  city_area: z.string().optional(),
  experience_years: z.number().int().nonnegative().optional(),
  skills: z.array(z.string()).optional(),
  seasonal_tags: z.array(z.string()).optional(),
});

type RegistrationInput = z.infer<typeof registrationFieldsSchema>;

export const proposeWorkerRegistrationSchema = registrationFieldsSchema;

const confirmWorkerRegistrationSchema = registrationFieldsSchema.extend({
  explicit_confirmed: z.boolean(),
  confirm_new_hub: z.boolean().optional(),
});

const setWorkerAvailabilitySchema = z.object({
  worker_id: z.string().min(1),
  hub_id: z.string().min(1).optional(),
  explicit_confirmed: z.boolean(),
  reason: z.string().min(1).optional(),
});

const YES_NO_REGISTRATION_REPLIES = [
  { label: "Yes", message: "Yes, confirm registration" },
  { label: "No", message: "No, cancel registration" },
];

const YES_NO_AVAILABILITY_REPLIES = [
  { label: "Yes", message: "Yes, change my availability" },
  { label: "No", message: "No, keep my availability as it is" },
];

type ResolvedRegistrationGeo = {
  state_code: string;
  state_name: string;
  district_id: string;
  district_name: string;
  geo_pk: string;
};

function resolveRegistrationGeo(input: {
  state_code?: string;
  state_name?: string;
  district_id?: string;
  district_name?: string;
}): ResolvedRegistrationGeo {
  const state_code = input.state_code?.trim().toUpperCase() || DEFAULT_STATE_CODE;
  const state_name =
    input.state_name?.trim() ||
    (state_code === DEFAULT_STATE_CODE ? DEFAULT_STATE_NAME : state_code);
  const district_id =
    (input.district_id ? normalizeHubId(input.district_id) : "") ||
    DEFAULT_DISTRICT_ID;
  const district_name =
    input.district_name?.trim() ||
    (district_id === DEFAULT_DISTRICT_ID ? DEFAULT_DISTRICT_NAME : district_id);
  return {
    state_code,
    state_name,
    district_id,
    district_name,
    geo_pk: buildGeoPk(state_code, district_id),
  };
}

function resolveRegistrationContact(
  toolName: "propose_worker_registration" | "confirm_worker_registration",
  suppliedContact: string | undefined,
  deps: AgentToolDeps,
):
  | { ok: true; contact: string; normalizedMobile: string; maskedContact: string }
  | { ok: false; status: string; reason: string } {
  const { collector, sessionMobile } = deps;
  const supplied = suppliedContact?.trim() || "";
  let rawContact = supplied || sessionMobile?.trim() || "";

  let normalized: { ok: true; mobile: string } | { ok: false; error: string };
  if (rawContact) {
    normalized = normalizeIndianMobile(rawContact);
    if (!normalized.ok && supplied && sessionMobile) {
      // The caller echoed a masked display value (e.g., "98****3210")
      // instead of the raw number. Masked values are display-only, so
      // recover the raw session mobile: normalizeIndianMobile must see
      // the original string, never a masked one.
      const sessionNormalized = normalizeIndianMobile(sessionMobile);
      if (
        sessionNormalized.ok &&
        supplied === maskMobile(sessionNormalized.mobile)
      ) {
        rawContact = sessionNormalized.mobile;
        normalized = sessionNormalized;
      }
    }
  } else {
    normalized = {
      ok: false,
      error: "A mobile number is required for worker registration.",
    };
  }

  if (!rawContact) {
    const reason = "A mobile number is required for worker registration.";
    collector.tool_trace.push({
      tool: toolName,
      status: "invalid_mobile",
      summary: reason,
    });
    return { ok: false, status: "invalid_mobile", reason };
  }

  if (!normalized.ok) {
    collector.tool_trace.push({
      tool: toolName,
      status: "invalid_mobile",
      summary: normalized.error,
    });
    return { ok: false, status: "invalid_mobile", reason: normalized.error };
  }

  if (sessionMobile) {
    const sessionNormalized = normalizeIndianMobile(sessionMobile);
    const sessionMasked = sessionNormalized.ok
      ? maskMobile(sessionNormalized.mobile)
      : maskMobile(sessionMobile);
    if (
      !sessionNormalized.ok ||
      sessionNormalized.mobile !== normalized.mobile
    ) {
      const reason = `Aap ${sessionMasked} se logged in hain. Registration ke liye wahi mobile number use karein.`;
      collector.tool_trace.push({
        tool: toolName,
        status: "ownership_mismatch",
        summary: `Provided contact does not match authenticated session ${sessionMasked}`,
      });
      return { ok: false, status: "ownership_mismatch", reason };
    }
  }

  return {
    ok: true,
    contact: normalized.mobile,
    normalizedMobile: normalized.mobile,
    maskedContact: maskMobile(normalized.mobile),
  };
}

function buildRegistrationDraft(
  input: RegistrationInput,
  contact: string,
  geo: ResolvedRegistrationGeo,
) {
  return {
    name: input.name,
    category: input.category,
    hub_name: input.hub_name,
    city_area: input.city_area ?? "",
    state_code: geo.state_code,
    state_name: geo.state_name,
    district_id: geo.district_id,
    district_name: geo.district_name,
    appointment_fee_inr: input.appointment_fee_inr,
    slot_hold_amount_inr: input.slot_hold_amount_inr ?? 0,
    contact_masked: maskMobile(contact),
    available_dates: input.available_dates ?? [],
    available_slots: input.available_slots ?? [],
  };
}

export async function propose_worker_registration(
  input: RegistrationInput,
  deps: AgentToolDeps,
) {
  const { repo, collector } = deps;
  const contactResult = resolveRegistrationContact(
    "propose_worker_registration",
    input.contact,
    deps,
  );
  if (!contactResult.ok) {
    return { status: contactResult.status, reason: contactResult.reason };
  }

  const hold = input.slot_hold_amount_inr ?? 0;
  if (hold > input.appointment_fee_inr) {
    const reason =
      "slot_hold_amount_inr must be between 0 and appointment_fee_inr (integer INR).";
    collector.tool_trace.push({
      tool: "propose_worker_registration",
      status: "validation_error",
      summary: reason,
    });
    return { status: "validation_error", reason };
  }

  const geo = resolveRegistrationGeo(input);
  const hubs = await repo.listHubs();
  const normalized_hub_id = normalizeHubId(input.hub_name);
  const existingHub = hubs.find((hub) => {
    const hubGeo = resolveHubGeo(hub);
    return (
      hub.hub_id === normalized_hub_id &&
      hubGeo.district_id.toLowerCase() === geo.district_id.toLowerCase()
    );
  });
  const similar = existingHub
    ? []
    : findSimilarHubs(input.hub_name, hubs, { district_id: geo.district_id });
  const similarHubs = similar.map((hub) => hub.display_name);
  const draft = buildRegistrationDraft(
    input,
    contactResult.contact,
    geo,
  );
  const prompt = "Kya main yeh registration confirm kar doon? Yes / No";
  const card = {
    type: "worker_registration_preview" as const,
    draft,
    normalized_hub_id,
    similar_hubs: similarHubs,
    requires_confirmation: true as const,
    prompt,
    quick_replies: YES_NO_REGISTRATION_REPLIES,
  };
  collector.ui_cards.push(card);

  const status =
    similarHubs.length > 0 ? "similar_hub_found" : "preview_ready";
  const summary =
    similarHubs.length > 0
      ? `Similar hub found in ${geo.district_name}: ${similarHubs.join(", ")}`
      : `Registration preview ready for ${input.name} at ${normalized_hub_id}`;
  collector.tool_trace.push({
    tool: "propose_worker_registration",
    status,
    summary,
  });

  return {
    status,
    requires_confirmation: true,
    normalized_hub_id,
    state_code: geo.state_code,
    state_name: geo.state_name,
    district_id: geo.district_id,
    district_name: geo.district_name,
    geo_pk: geo.geo_pk,
    suggestions: similarHubs,
    similar_hubs: similarHubs,
    draft,
    preview: draft,
    prompt,
    card,
  };
}

export async function confirm_worker_registration(
  input: RegistrationInput & {
    explicit_confirmed: boolean;
    confirm_new_hub?: boolean;
  },
  deps: AgentToolDeps,
) {
  const { repo, collector, now } = deps;

  if (input.explicit_confirmed !== true) {
    collector.tool_trace.push({
      tool: "confirm_worker_registration",
      status: "confirmation_required",
      summary: "Explicit confirmation required to register a worker",
    });
    return {
      status: "confirmation_required",
      reason:
        "Explicit confirmation is required before registering a worker. Show the preview and ask Yes / No first.",
    };
  }

  const contactResult = resolveRegistrationContact(
    "confirm_worker_registration",
    input.contact,
    deps,
  );
  if (!contactResult.ok) {
    return { status: contactResult.status, reason: contactResult.reason };
  }

  const hold = input.slot_hold_amount_inr ?? 0;
  if (hold > input.appointment_fee_inr) {
    const reason =
      "slot_hold_amount_inr must be between 0 and appointment_fee_inr (integer INR).";
    collector.tool_trace.push({
      tool: "confirm_worker_registration",
      status: "validation_error",
      summary: reason,
    });
    return { status: "validation_error", reason };
  }

  const geo = resolveRegistrationGeo(input);
  const worker_id = `W-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const last_confirmed_at = getNowIST(now).iso;

  try {
    const result = await registerWorkerWithHubCheck(repo, {
      hub_name: input.hub_name,
      city_area: input.city_area,
      confirm_new_hub: input.confirm_new_hub,
      state_code: geo.state_code,
      state_name: geo.state_name,
      district_id: geo.district_id,
      district_name: geo.district_name,
      worker: {
        worker_id,
        hub_id: normalizeHubId(input.hub_name),
        name: input.name,
        contact: contactResult.contact,
        category: input.category,
        skills: input.skills ?? [],
        seasonal_tags: input.seasonal_tags ?? [],
        experience_years: input.experience_years ?? 0,
        appointment_fee_inr: input.appointment_fee_inr,
        slot_hold_amount_inr: hold,
        available_dates: input.available_dates ?? [],
        available_slots: input.available_slots ?? [],
        unavailable_dates: [],
        work_photo_urls: [],
        last_confirmed_at,
        status: "active",
      },
    });

    if (result.status === "similar_hub_found") {
      const suggestions = result.suggestions ?? [];
      collector.tool_trace.push({
        tool: "confirm_worker_registration",
        status: "similar_hub_found",
        summary: `Similar hub prevents registration: ${suggestions.join(", ")}`,
      });
      return {
        status: "similar_hub_found",
        normalized_hub_id: result.normalized_hub_id,
        suggestions,
      };
    }

    const hub = result.hub as MarketHub;
    const worker = result.worker as WorkerProfile;
    collector.ui_cards.push({
      type: "worker_registered",
      worker,
      hub,
    });
    collector.tool_trace.push({
      tool: "confirm_worker_registration",
      status: "registered",
      summary: `Registered ${worker.name} (${worker.worker_id}) at ${hub.display_name}`,
    });
    return {
      status: "registered",
      worker,
      hub,
    };
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Invalid worker registration data.";
    collector.tool_trace.push({
      tool: "confirm_worker_registration",
      status: "validation_error",
      summary: reason,
    });
    return { status: "validation_error", reason };
  }
}

function hubOrStub(hub: MarketHub | null, hub_id: string): MarketHub {
  return (
    hub ?? {
      hub_id,
      display_name: hub_id,
      city_area: "",
      aliases: [],
      created_at: "",
    }
  );
}

export async function set_worker_availability(
  input: {
    worker_id: string;
    hub_id?: string;
    explicit_confirmed: boolean;
    reason?: string;
  },
  deps: AgentToolDeps,
) {
  const { repo, collector, now, sessionMobile } = deps;

  const worker = input.hub_id
    ? await repo.getWorker(input.hub_id, input.worker_id)
    : ((await repo.listAllWorkers()).find(
        (candidate) => candidate.worker_id === input.worker_id,
      ) ?? null);

  if (!worker) {
    collector.tool_trace.push({
      tool: "set_worker_availability",
      status: "worker_not_found",
      summary: `Worker ${input.worker_id} not found`,
    });
    return {
      status: "worker_not_found",
      reason: "Worker not found.",
      worker_id: input.worker_id,
    };
  }

  const workerMobile = normalizeIndianMobile(worker.contact);
  const workerMasked = workerMobile.ok
    ? maskMobile(workerMobile.mobile)
    : maskMobile(worker.contact);

  if (!sessionMobile) {
    const reason = `Please log in with the worker's registered mobile ${workerMasked} before changing availability.`;
    collector.tool_trace.push({
      tool: "set_worker_availability",
      status: "auth_required",
      summary: `Login required for worker ${workerMasked}`,
    });
    return {
      status: "auth_required",
      reason,
      worker_id: worker.worker_id,
      hub_id: worker.hub_id,
    };
  }

  const sessionNormalized = normalizeIndianMobile(sessionMobile);
  const sessionMasked = sessionNormalized.ok
    ? maskMobile(sessionNormalized.mobile)
    : maskMobile(sessionMobile);
  if (
    !workerMobile.ok ||
    !sessionNormalized.ok ||
    sessionNormalized.mobile !== workerMobile.mobile
  ) {
    const reason = `Aap ${sessionMasked} se logged in hain, lekin yeh worker profile ${workerMasked} ka hai. Sirf apni availability badal sakte hain.`;
    collector.tool_trace.push({
      tool: "set_worker_availability",
      status: "ownership_mismatch",
      summary: `Session ${sessionMasked} does not match worker ${workerMasked}`,
    });
    return {
      status: "ownership_mismatch",
      reason,
      worker_id: worker.worker_id,
      hub_id: worker.hub_id,
      session_mobile_masked: sessionMasked,
      worker_mobile_masked: workerMasked,
    };
  }

  const nowIST = getNowIST(now);
  const nowMs = Date.parse(nowIST.iso);
  const locks = await repo.listSlotLocksByWorker(worker.worker_id);
  const activeLockCount = locks.filter((lock) =>
    isSlotLockActive(lock, nowMs),
  ).length;
  const previous_status: WorkerStatus = worker.status;
  const target_status: WorkerStatus =
    previous_status === "active" ? "unavailable_fog_illness" : "active";
  const hub = hubOrStub(await repo.getHub(worker.hub_id), worker.hub_id);

  if (input.explicit_confirmed !== true) {
    const message =
      target_status === "unavailable_fog_illness"
        ? `Aapko unavailable mark karne par ${activeLockCount} active booking(s) cancel ho sakti hain. Kya aap pakka karte hain? Yes / No`
        : "Aapko wapas available mark karna hai. Kya aap pakka karte hain? Yes / No";
    const card = {
      type: "worker_availability_preview" as const,
      worker_id: worker.worker_id,
      worker_name: worker.name,
      hub_id: worker.hub_id,
      hub_name: hub.display_name,
      current_status: previous_status,
      target_status,
      affected_active_bookings: activeLockCount,
      affected_bookings_count: activeLockCount,
      requires_confirmation: true as const,
      message,
      quick_replies: YES_NO_AVAILABILITY_REPLIES,
    };
    collector.ui_cards.push(card);
    collector.tool_trace.push({
      tool: "set_worker_availability",
      status: "confirmation_required",
      summary: `Preview ready for ${worker.name}: ${activeLockCount} active booking(s) affected; target ${target_status}`,
    });
    return {
      status: "confirmation_required",
      requires_confirmation: true,
      worker_id: worker.worker_id,
      hub_id: worker.hub_id,
      worker_name: worker.name,
      current_status: previous_status,
      target_status,
      affected_active_bookings: activeLockCount,
      affected_bookings_count: activeLockCount,
      message,
      preview: card,
    };
  }

  let updatedWorker: WorkerProfile;
  let affectedBookings: Array<{
    slot_key: string;
    booking_id: string;
    backup_workers?: BackupEntry[];
  }> = [];

  if (target_status === "unavailable_fog_illness") {
    const ripple = await markWorkerUnavailableAndRipple(
      repo,
      {
        hub_id: worker.hub_id,
        worker_id: worker.worker_id,
        reason: input.reason,
      },
      { now },
    );
    updatedWorker = ripple.worker;
    affectedBookings = ripple.affected_bookings;
  } else {
    await repo.updateWorkerStatus(
      worker.hub_id,
      worker.worker_id,
      "active",
      nowIST.iso,
    );
    updatedWorker =
      (await repo.getWorker(worker.hub_id, worker.worker_id)) ?? {
        ...worker,
        status: "active",
        last_confirmed_at: nowIST.iso,
      };
  }

  const message =
    target_status === "unavailable_fog_illness"
      ? `${updatedWorker.name} ko unavailable mark kar diya gaya. ${affectedBookings.length} booking(s) affect hui.`
      : `${updatedWorker.name} ab available hai.`;

  collector.ui_cards.push({
    type: "worker_availability_updated",
    worker: updatedWorker,
    hub,
    previous_status,
    status: target_status,
    affected_bookings: affectedBookings,
    affected_active_bookings: affectedBookings.length,
    message,
  });
  collector.tool_trace.push({
    tool: "set_worker_availability",
    status: "updated",
    summary: `${updatedWorker.name} availability set to ${target_status}; ${affectedBookings.length} affected booking(s)`,
  });

  return {
    status: "updated",
    worker: updatedWorker,
    hub,
    previous_status,
    new_status: target_status,
    target_status,
    affected_bookings: affectedBookings,
    affected_active_bookings: affectedBookings.length,
    message,
  };
}

export function createWorkerTools(deps: AgentToolDeps) {
  return [
    tool({
      name: "propose_worker_registration",
      description:
        "Preview a worker registration without writing anything. Checks for similar hubs in the same district and asks for explicit Yes/No confirmation.",
      inputSchema: proposeWorkerRegistrationSchema,
      callback: instrumentToolCallback(
        "propose_worker_registration",
        deps,
        (input) =>
          propose_worker_registration(input as RegistrationInput, deps),
      ),
    }),
    tool({
      name: "confirm_worker_registration",
      description:
        "Register a worker at a hub after explicit Yes confirmation. Persists the worker and hub with geo fields.",
      inputSchema: confirmWorkerRegistrationSchema,
      callback: instrumentToolCallback(
        "confirm_worker_registration",
        deps,
        (input) =>
          confirm_worker_registration(
            input as RegistrationInput & {
              explicit_confirmed: boolean;
              confirm_new_hub?: boolean;
            },
            deps,
          ),
      ),
    }),
    tool({
      name: "set_worker_availability",
      description:
        "Toggle a worker between active and unavailable_fog_illness. Requires the logged-in session mobile to match the worker's contact and explicit confirmation; unavailable status reuses booking cancellation ripple logic.",
      inputSchema: setWorkerAvailabilitySchema,
      callback: instrumentToolCallback(
        "set_worker_availability",
        deps,
        (input) =>
          set_worker_availability(
            input as {
              worker_id: string;
              hub_id?: string;
              explicit_confirmed: boolean;
              reason?: string;
            },
            deps,
          ),
      ),
    }),
  ];
}
