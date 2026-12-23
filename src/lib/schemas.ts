import { z } from "zod";

export const WorkerCategorySchema = z.enum([
  "electrician",
  "plumber",
  "carpenter",
  "painter",
  "labour_helper",
]);
export type WorkerCategory = z.infer<typeof WorkerCategorySchema>;

export const WorkerStatusSchema = z.enum([
  "active",
  "unavailable_fog_illness",
]);
export type WorkerStatus = z.infer<typeof WorkerStatusSchema>;

export const HoldStatusSchema = z.enum([
  "simulated_hold_confirmed",
  "cancelled_by_worker",
  "cancelled_by_customer",
  "expired",
]);
export type HoldStatus = z.infer<typeof HoldStatusSchema>;

export const DEFAULT_STATE_CODE = "BR";
export const DEFAULT_STATE_NAME = "Bihar";
export const DEFAULT_DISTRICT_ID = "patna";
export const DEFAULT_DISTRICT_NAME = "Patna";

export function buildGeoPk(stateCode: string, districtId: string): string {
  return `${stateCode}#${districtId}`;
}

const MarketHubObjectSchema = z.object({
  hub_id: z.string().min(1),
  display_name: z.string().min(1),
  city_area: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  state_code: z.string().min(1).default(DEFAULT_STATE_CODE).optional(),
  state_name: z.string().min(1).default(DEFAULT_STATE_NAME).optional(),
  district_id: z.string().min(1).default(DEFAULT_DISTRICT_ID).optional(),
  district_name: z.string().min(1).default(DEFAULT_DISTRICT_NAME).optional(),
  geo_pk: z.string().min(1).optional(),
  created_at: z.string().datetime({ offset: true }),
});

export const MarketHubSchema = MarketHubObjectSchema.transform((hub) => {
  const state_code = hub.state_code ?? DEFAULT_STATE_CODE;
  const district_id = hub.district_id ?? DEFAULT_DISTRICT_ID;
  return {
    ...hub,
    state_code,
    state_name: hub.state_name ?? DEFAULT_STATE_NAME,
    district_id,
    district_name: hub.district_name ?? DEFAULT_DISTRICT_NAME,
    geo_pk: hub.geo_pk ?? buildGeoPk(state_code, district_id),
  };
});

type ParsedMarketHub = z.infer<typeof MarketHubSchema>;
export type MarketHub = Omit<
  ParsedMarketHub,
  "state_code" | "state_name" | "district_id" | "district_name" | "geo_pk"
> & {
  state_code?: string;
  state_name?: string;
  district_id?: string;
  district_name?: string;
  geo_pk?: string;
};

export type ResolvedHubGeo = {
  state_code: string;
  state_name: string;
  district_id: string;
  district_name: string;
  geo_pk: string;
};

export function resolveHubGeo(
  hub: Partial<Pick<
    MarketHub,
    "state_code" | "state_name" | "district_id" | "district_name" | "geo_pk"
  >>,
): ResolvedHubGeo {
  const state_code = hub.state_code?.trim() || DEFAULT_STATE_CODE;
  const district_id = hub.district_id?.trim() || DEFAULT_DISTRICT_ID;
  return {
    state_code,
    state_name: hub.state_name?.trim() || DEFAULT_STATE_NAME,
    district_id,
    district_name: hub.district_name?.trim() || DEFAULT_DISTRICT_NAME,
    geo_pk: hub.geo_pk?.trim() || buildGeoPk(state_code, district_id),
  };
}

export function applyHubGeoDefaults(hub: MarketHub): MarketHub {
  return {
    ...hub,
    ...resolveHubGeo(hub),
  };
}

export const WorkerProfileSchema = z.object({
  hub_id: z.string().min(1),
  worker_id: z.string().min(1),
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
  unavailable_dates: z.array(z.string()).default([]),
  profile_photo_url: z.string().url().optional(),
  work_photo_urls: z.array(z.string().url()).default([]),
  state_code: z.string().min(1).optional(),
  district_id: z.string().min(1).optional(),
  geo_pk: z.string().min(1).optional(),
  last_confirmed_at: z.string().datetime({ offset: true }),
  status: WorkerStatusSchema,
})
.refine(
  (data) => data.slot_hold_amount_inr >= 0 && data.slot_hold_amount_inr <= data.appointment_fee_inr,
  {
    message: "slot_hold_amount_inr must be between 0 and appointment_fee_inr (integer INR)",
    path: ["slot_hold_amount_inr"],
  },
);
export type WorkerProfile = z.infer<typeof WorkerProfileSchema>;

export type ResolvedWorkerGeo = ResolvedHubGeo;

export function resolveWorkerGeo(
  worker: Partial<Pick<WorkerProfile, "state_code" | "district_id" | "geo_pk">>,
  hub?: Partial<Pick<
    MarketHub,
    "state_code" | "state_name" | "district_id" | "district_name" | "geo_pk"
  >> | null,
): ResolvedWorkerGeo {
  const hubGeo = hub ? resolveHubGeo(hub) : null;
  const state_code =
    worker.state_code?.trim() || hubGeo?.state_code || DEFAULT_STATE_CODE;
  const district_id =
    worker.district_id?.trim() || hubGeo?.district_id || DEFAULT_DISTRICT_ID;
  return {
    state_code,
    state_name:
      hubGeo?.state_name ||
      (state_code === DEFAULT_STATE_CODE ? DEFAULT_STATE_NAME : state_code),
    district_id,
    district_name:
      hubGeo?.district_name ||
      (district_id === DEFAULT_DISTRICT_ID ? DEFAULT_DISTRICT_NAME : district_id),
    geo_pk:
      worker.geo_pk?.trim() || hubGeo?.geo_pk || buildGeoPk(state_code, district_id),
  };
}

export const SlotLockSchema = z.object({
  slot_key: z.string().min(1),
  booking_id: z.string().min(1),
  worker_id: z.string().min(1),
  hub_id: z.string().min(1),
  date: z.string(),
  slot_time: z.string(),
  customer_name: z.string().min(1),
  mobile: z.string().min(1),
  appointment_fee_inr: z.number().int().nonnegative(),
  slot_hold_amount_inr: z.number().int().nonnegative(),
  balance_on_visit_inr: z.number().int().nonnegative(),
  idempotency_key: z.string().min(1),
  hold_status: HoldStatusSchema,
  created_at: z.string().datetime({ offset: true }),
  expires_at: z.string().datetime({ offset: true }).optional(),
  cancelled_at: z.string().datetime({ offset: true }).optional(),
  cancelled_reason: z.string().optional(),
  rescheduled_from_booking_id: z.string().optional(),
})
.refine(
  (data) => data.balance_on_visit_inr === data.appointment_fee_inr - data.slot_hold_amount_inr,
  {
    message: "balance_on_visit_inr must equal appointment_fee_inr - slot_hold_amount_inr",
    path: ["balance_on_visit_inr"],
  },
);
export type SlotLock = z.infer<typeof SlotLockSchema>;

export function buildSlotKey(workerId: string, date: string, slotTime: string): string {
  return `${workerId}#${date}#${slotTime}`;
}

export function computeBookingBreakdown(
  appointmentFeeInr: number,
  slotHoldAmountInr = 0,
) {
  if (
    !Number.isInteger(appointmentFeeInr) ||
    appointmentFeeInr < 0 ||
    !Number.isInteger(slotHoldAmountInr) ||
    slotHoldAmountInr < 0
  ) {
    throw new Error("appointmentFeeInr and slotHoldAmountInr must be non-negative integers");
  }
  if (slotHoldAmountInr > appointmentFeeInr) {
    throw new Error("slotHoldAmountInr must not exceed appointmentFeeInr");
  }
  const balance = appointmentFeeInr - slotHoldAmountInr;
  return {
    appointment_fee_inr: appointmentFeeInr,
    slot_hold_amount_inr: slotHoldAmountInr,
    balance_on_visit_inr: balance,
    payment_mode: slotHoldAmountInr === 0 ? "pay_full_on_visit" : "partial_hold",
  };
}
