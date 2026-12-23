import {
  MarketHubSchema,
  WorkerProfileSchema,
  DEFAULT_DISTRICT_ID,
  DEFAULT_DISTRICT_NAME,
  DEFAULT_STATE_CODE,
  DEFAULT_STATE_NAME,
  buildGeoPk,
  type MarketHub,
  type WorkerProfile,
} from "./schemas";
import { normalizeHubId } from "./hub-normalizer";

const PATNA_HUB_GEO = {
  state_code: DEFAULT_STATE_CODE,
  state_name: DEFAULT_STATE_NAME,
  district_id: DEFAULT_DISTRICT_ID,
  district_name: DEFAULT_DISTRICT_NAME,
  geo_pk: buildGeoPk(DEFAULT_STATE_CODE, DEFAULT_DISTRICT_ID),
};

const PATNA_WORKER_GEO = {
  state_code: PATNA_HUB_GEO.state_code,
  district_id: PATNA_HUB_GEO.district_id,
  geo_pk: PATNA_HUB_GEO.geo_pk,
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function defaultBaseDateIST(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5 * 60 * 60 * 1000 + 30 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
}

function addDaysIST(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00+05:30");
  d.setDate(d.getDate() + days);
  return fmtDate(d);
}

const hubsRaw: MarketHub[] = [
  {
    hub_id: normalizeHubId("Kankarbagh Main Market"),
    display_name: "Kankarbagh Main Market",
    city_area: "Kankarbagh, Patna",
    aliases: ["kankarbagh", "kankar bagh", "kankarbagh mkt", "kankarbagh main market"],
    ...PATNA_HUB_GEO,
    created_at: "2026-12-01T09:00:00+05:30",
  },
  {
    hub_id: normalizeHubId("Bailey Road Chowk"),
    display_name: "Bailey Road Chowk",
    city_area: "Bailey Road, Patna",
    aliases: ["bailey road", "bailey road chowk", "bailey road market"],
    ...PATNA_HUB_GEO,
    created_at: "2026-12-01T09:30:00+05:30",
  },
  {
    hub_id: normalizeHubId("Danapur Bazaar"),
    display_name: "Danapur Bazaar",
    city_area: "Danapur, Patna",
    aliases: ["danapur", "danapur bazaar", "danapur mkt"],
    ...PATNA_HUB_GEO,
    created_at: "2026-12-01T10:00:00+05:30",
  },
  {
    hub_id: normalizeHubId("Phulwari Sharif Haat"),
    display_name: "Phulwari Sharif Haat",
    city_area: "Phulwari Sharif, Patna",
    aliases: ["phulwari sharif", "phulwari sharif haat", "phulwari haat"],
    ...PATNA_HUB_GEO,
    created_at: "2026-12-01T10:30:00+05:30",
  },
];

function buildWorkersRaw(baseDate: string) {
  const RECENT = `${baseDate}T10:00:00+05:30`;
  const STALE_A = `${addDaysIST(baseDate, -2)}T10:00:00+05:30`;
  const STALE_B = `${addDaysIST(baseDate, -2)}T08:00:00+05:30`;

  return [
    {
      hub_id: "kankarbagh-main-market",
      worker_id: "W-001",
      ...PATNA_WORKER_GEO,
    name: "Raju Electrician",
    contact: "+91-90000-00001",
    category: "electrician",
    skills: ["electrical", "geyser", "wiring"],
    seasonal_tags: ["Shaadi Lights", "Geyser Repair"],
    experience_years: 5,
    appointment_fee_inr: 300,
    slot_hold_amount_inr: 0,
    rating: 4.8,
    available_dates: [addDaysIST(baseDate, 1), addDaysIST(baseDate, 2)],
    available_slots: ["19:00", "20:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "kankarbagh-main-market",
    worker_id: "W-002",
    ...PATNA_WORKER_GEO,
    name: "Amit Electrician",
    contact: "+91-90000-00002",
    category: "electrician",
    skills: ["electrical", "geyser", "heater"],
    seasonal_tags: ["Winter Heater Setup", "Geyser Repair"],
    experience_years: 6,
    appointment_fee_inr: 350,
    slot_hold_amount_inr: 100,
    rating: 4.9,
    available_dates: [addDaysIST(baseDate, 1)],
    available_slots: ["19:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "kankarbagh-main-market",
    worker_id: "W-003",
    ...PATNA_WORKER_GEO,
    name: "Sita Plumber",
    contact: "+91-90000-00003",
    category: "plumber",
    skills: ["plumbing", "geyser"],
    seasonal_tags: ["Geyser Repair"],
    experience_years: 4,
    appointment_fee_inr: 250,
    slot_hold_amount_inr: 50,
    rating: 4.5,
    available_dates: [addDaysIST(baseDate, 2)],
    available_slots: ["10:00"],
    last_confirmed_at: STALE_A,
    status: "unavailable_fog_illness",
  },
  {
    hub_id: "bailey-road-chowk",
    worker_id: "W-004",
    ...PATNA_WORKER_GEO,
    name: "Raju Electrician",
    contact: "+91-90000-00004",
    category: "electrician",
    skills: ["electrical", "lighting"],
    seasonal_tags: ["Christmas Decor"],
    experience_years: 5,
    appointment_fee_inr: 300,
    slot_hold_amount_inr: 0,
    rating: 4.7,
    available_dates: [addDaysIST(baseDate, 1), addDaysIST(baseDate, 2)],
    available_slots: ["18:00", "19:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "bailey-road-chowk",
    worker_id: "W-005",
    ...PATNA_WORKER_GEO,
    name: "Ravi Carpenter",
    contact: "+91-90000-00005",
    category: "carpenter",
    skills: ["carpentry", "furniture"],
    seasonal_tags: ["Winter Heater Setup"],
    experience_years: 8,
    appointment_fee_inr: 400,
    slot_hold_amount_inr: 75,
    rating: 4.6,
    available_dates: [addDaysIST(baseDate, 1)],
    available_slots: ["11:00"],
    last_confirmed_at: STALE_B,
    status: "active",
  },
  {
    hub_id: "bailey-road-chowk",
    worker_id: "W-006",
    ...PATNA_WORKER_GEO,
    name: "Meena Painter",
    contact: "+91-90000-00006",
    category: "painter",
    skills: ["painting"],
    seasonal_tags: ["Christmas Decor"],
    experience_years: 3,
    appointment_fee_inr: 200,
    slot_hold_amount_inr: 60,
    rating: 4.4,
    available_dates: [addDaysIST(baseDate, 2)],
    available_slots: ["14:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "danapur-bazaar",
    worker_id: "W-007",
    ...PATNA_WORKER_GEO,
    name: "Arun Plumber",
    contact: "+91-90000-00007",
    category: "plumber",
    skills: ["plumbing", "geyser"],
    seasonal_tags: ["Geyser Repair"],
    experience_years: 6,
    appointment_fee_inr: 300,
    slot_hold_amount_inr: 90,
    rating: 4.7,
    available_dates: [addDaysIST(baseDate, 1)],
    available_slots: ["16:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "danapur-bazaar",
    worker_id: "W-008",
    ...PATNA_WORKER_GEO,
    name: "Kavita Carpenter",
    contact: "+91-90000-00008",
    category: "carpenter",
    skills: ["carpentry"],
    seasonal_tags: ["Winter Heater Setup"],
    experience_years: 5,
    appointment_fee_inr: 250,
    slot_hold_amount_inr: 50,
    rating: 4.5,
    available_dates: [addDaysIST(baseDate, 1), addDaysIST(baseDate, 2)],
    available_slots: ["10:00", "15:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "danapur-bazaar",
    worker_id: "W-009",
    ...PATNA_WORKER_GEO,
    name: "Labourer One",
    contact: "+91-90000-00009",
    category: "labour_helper",
    skills: [],
    seasonal_tags: [],
    experience_years: 2,
    appointment_fee_inr: 150,
    slot_hold_amount_inr: 40,
    available_dates: [addDaysIST(baseDate, 1)],
    available_slots: ["09:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "phulwari-sharif-haat",
    worker_id: "W-010",
    ...PATNA_WORKER_GEO,
    name: "Anil Electrician",
    contact: "+91-90000-00010",
    category: "electrician",
    skills: ["electrical", "lighting"],
    seasonal_tags: ["Shaadi Lights"],
    experience_years: 7,
    appointment_fee_inr: 300,
    slot_hold_amount_inr: 120,
    rating: 4.8,
    available_dates: [addDaysIST(baseDate, 2)],
    available_slots: ["19:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "phulwari-sharif-haat",
    worker_id: "W-011",
    ...PATNA_WORKER_GEO,
    name: "Sunita Plumber",
    contact: "+91-90000-00011",
    category: "plumber",
    skills: ["plumbing", "geyser"],
    seasonal_tags: ["Geyser Repair"],
    experience_years: 4,
    appointment_fee_inr: 280,
    slot_hold_amount_inr: 80,
    rating: 4.6,
    available_dates: [addDaysIST(baseDate, 1)],
    available_slots: ["17:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
  {
    hub_id: "phulwari-sharif-haat",
    worker_id: "W-012",
    ...PATNA_WORKER_GEO,
    name: "Deepak Labourer",
    contact: "+91-90000-00012",
    category: "labour_helper",
    skills: [],
    seasonal_tags: [],
    experience_years: 3,
    appointment_fee_inr: 200,
    slot_hold_amount_inr: 30,
    available_dates: [addDaysIST(baseDate, 1)],
    available_slots: ["09:00", "14:00"],
    last_confirmed_at: RECENT,
    status: "active",
  },
];
}

export function buildDemoSeed(baseDateIST?: string): {
  hubs: MarketHub[];
  workers: WorkerProfile[];
  raceDemoTarget: WorkerProfile;
} {
  const base = baseDateIST ?? defaultBaseDateIST();

  const hubs = hubsRaw.map((hub) => MarketHubSchema.parse(hub));
  const workers = buildWorkersRaw(base).map((worker) => WorkerProfileSchema.parse(worker));

  const raceDemoTarget = workers.find((w) => w.worker_id === "W-002")!;

  return { hubs, workers, raceDemoTarget };
}
