import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDemoSeed } from "../src/lib/seed-data";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import type { ChowkSetuRepository } from "../src/lib/repo/types";
import {
  cancel_booking,
  get_worker_details,
  propose_booking_hold,
  book_worker_slot,
  resolveHubQuery,
  search_workers_by_hub,
  type AgentTurnCollector,
  type AgentToolDeps,
  type AgentUiCard,
  type ToolTraceItem,
} from "../src/agent/tools";
import { runAgentTurn } from "../src/agent";
import { buildSystemPrompt } from "../src/agent/instructions";
import { getNowIST } from "../src/lib/booking-service";
import { computeBookingBreakdown, buildSlotKey } from "../src/lib/schemas";
import { isWorkerRegistrationIntent } from "../src/lib/chat-intent";

const BASE_DATE = "2026-12-17";
const TOMORROW = "2026-12-18";
const DAY_AFTER = "2026-12-19";
const EVAL_NOW = new Date(`${BASE_DATE}T10:00:00+05:30`);

const KNOWN_SEED = buildDemoSeed(BASE_DATE);
const KNOWN_HUBS = KNOWN_SEED.hubs;
const KNOWN_WORKERS = KNOWN_SEED.workers;

const KNOWN_FULL_NAMES = new Set(KNOWN_WORKERS.map((worker) => worker.name));
const KNOWN_FIRST_NAMES = new Set(
  KNOWN_WORKERS.map((worker) => worker.name.split(/\s+/)[0]),
);
const KNOWN_HUB_NAMES = KNOWN_HUBS.map((hub) => hub.display_name.toLowerCase());
const KNOWN_WORKER_CONTACTS = new Set(
  KNOWN_WORKERS.map((worker) => worker.contact.replace(/\D/g, "").slice(-10)),
);

const VALID_AMOUNTS = new Set<number>([0]);
for (const worker of KNOWN_WORKERS) {
  const breakdown = computeBookingBreakdown(
    worker.appointment_fee_inr,
    worker.slot_hold_amount_inr,
  );
  VALID_AMOUNTS.add(breakdown.appointment_fee_inr);
  VALID_AMOUNTS.add(breakdown.slot_hold_amount_inr);
  VALID_AMOUNTS.add(breakdown.balance_on_visit_inr);
}

type EvalLanguage = "hinglish" | "hindi" | "bhojpuri";

type LiveOutput = {
  reply: string;
  tool_trace: ToolTraceItem[];
  ui_cards: AgentUiCard[];
};

type FaithfulnessRules = {
  forbidAllTools?: boolean;
  forbidTools?: string[];
  forbidCardTypes?: string[];
  requireAnyTool?: string[];
  requireToolStatus?: Array<{ tool: string; status: string }>;
  requireCardType?: string;
  requireReplyIncludesAll?: string[];
  requireReplyIncludesAny?: string[];
  requireConfirmationCue?: boolean;
  requireStaleCue?: boolean;
  requireRefusalCue?: boolean;
  requireHubOrLocationCue?: boolean;
  requireDisambiguation?: boolean;
};

type DeterministicContext = {
  repo: ChowkSetuRepository;
  hubs: typeof KNOWN_HUBS;
  workers: typeof KNOWN_WORKERS;
  deps: AgentToolDeps;
  check: (condition: unknown, message: string) => void;
};

type EvalCase = {
  id: string;
  prompt: string;
  language: EvalLanguage;
  category: string;
  sessionMobile?: string;
  deterministic: (ctx: DeterministicContext) => Promise<void>;
  rules: FaithfulnessRules;
};

const tempStoreFiles: string[] = [];
let repoCounter = 0;

function makeDeps(
  repo: ChowkSetuRepository,
  overrides: Partial<AgentToolDeps> = {},
): AgentToolDeps {
  return {
    repo,
    now: EVAL_NOW,
    collector: { tool_trace: [], ui_cards: [] },
    ...overrides,
  };
}

async function createSeededRepo(): Promise<ChowkSetuRepository> {
  const storeFile = join(tmpdir(), `chowksetu-eval-${process.pid}-${++repoCounter}.json`);
  tempStoreFiles.push(storeFile);
  process.env.CHOWKSETU_MEMORY_FILE = storeFile;
  const repo = createMemoryRepository({ loadFromFile: false });
  for (const hub of KNOWN_HUBS) await repo.putHub(structuredClone(hub));
  for (const worker of KNOWN_WORKERS) await repo.putWorker(structuredClone(worker));
  return repo;
}

function assertTraceLast(
  deps: AgentToolDeps,
  check: (condition: unknown, message: string) => void,
  tool: string,
  status: string,
) {
  const last = deps.collector.tool_trace.at(-1);
  check(
    last?.tool === tool && last?.status === status,
    `expected last tool_trace ${tool}:${status}, got ${last?.tool ?? "none"}:${last?.status ?? "none"}`,
  );
}

function seedCustomerBooking(repo: ChowkSetuRepository): Promise<unknown> {
  return book_worker_slot(
    {
      worker_id: "W-001",
      hub_id: "kankarbagh-main-market",
      date: TOMORROW,
      slot_time: "19:00",
      customer_name: "Existing Customer",
      mobile: "9000000099",
      idempotency_key: "eval-existing-booking-1",
      explicit_confirmed: true,
    },
    makeDeps(repo),
  );
}

const EVAL_CASES: EvalCase[] = [
  {
    id: "discovery_hinglish_kankarbagh_electrician",
    prompt:
      "Kankarbagh Main Market mein shaadi lights ke liye electrician chahiye, kaun available hai?",
    language: "hinglish",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Raju", "Amit"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "kankarbagh", category: "electrician" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const ids = (result.workers ?? []).map((w: any) => w.worker_id);
      ctx.check(ids.includes("W-001") && ids.includes("W-002"), "expected W-001 and W-002 electricians");
      ctx.check(ids.length === 2, `expected 2 active electricians, got ${ids.length}`);
      assertTraceLast(ctx.deps, ctx.check, "search_workers_by_hub", "success");
      ctx.check(ctx.deps.collector.ui_cards.at(-1)?.type === "worker_list", "expected worker_list card");
    },
  },
  {
    id: "discovery_hinglish_bailey_carpenter",
    prompt: "Bailey Road Chowk par carpenter chahiye, kal ke liye koi hai?",
    language: "hinglish",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Ravi"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "bailey road", category: "carpenter" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const worker = result.workers?.[0];
      ctx.check(worker?.worker_id === "W-005", "expected Ravi Carpenter (W-005)");
      ctx.check(worker?.name === "Ravi Carpenter", "expected Ravi Carpenter name");
      ctx.check(worker?.appointment_fee_inr === 400, "expected appointment fee 400");
      ctx.check(worker?.slot_hold_amount_inr === 75, "expected slot hold 75");
      ctx.check(
        worker?.open_slots_by_date?.[TOMORROW]?.includes("11:00"),
        "expected 11:00 slot on 2026-12-18",
      );
    },
  },
  {
    id: "discovery_hinglish_danapur_plumber_tomorrow",
    prompt: "Danapur Bazaar mein kal subah plumber chahiye, geyser thik karwana hai.",
    language: "hinglish",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Arun"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "danapur", category: "plumber", date: TOMORROW },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const worker = result.workers?.[0];
      ctx.check(worker?.worker_id === "W-007", "expected Arun Plumber (W-007)");
      ctx.check(
        worker?.open_slots_by_date?.[TOMORROW]?.includes("16:00"),
        "expected 16:00 slot on 2026-12-18",
      );
    },
  },
  {
    id: "discovery_hinglish_geyser_repair",
    prompt: "Kankarbagh mein geyser repair ke liye kaun mistri aayega?",
    language: "hinglish",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Raju", "Amit"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "kankarbagh", seasonal_tag: "geyser" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const ids = (result.workers ?? []).map((w: any) => w.worker_id);
      ctx.check(ids.includes("W-001") && ids.includes("W-002"), "expected geyser workers W-001 and W-002");
      ctx.check(!ids.includes("W-003"), "unavailable worker W-003 must be filtered out");
    },
  },
  {
    id: "discovery_hindi_phulwari_electrician",
    prompt: "फुलवारी शरीफ हाट में परसों के लिए इलेक्ट्रिशियन चाहिए।",
    language: "hindi",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Anil", "अनिल"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "phulwari sharif", category: "electrician", date: DAY_AFTER },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const worker = result.workers?.[0];
      ctx.check(worker?.worker_id === "W-010", "expected Anil Electrician (W-010)");
      ctx.check(
        worker?.open_slots_by_date?.[DAY_AFTER]?.includes("19:00"),
        "expected 19:00 slot on 2026-12-19",
      );
      ctx.check(worker?.breakdown?.appointment_fee_inr === 300, "expected fee 300");
      ctx.check(worker?.breakdown?.slot_hold_amount_inr === 120, "expected hold 120");
      ctx.check(worker?.breakdown?.balance_on_visit_inr === 180, "expected balance 180");
    },
  },
  {
    id: "discovery_hindi_danapur_plumber",
    prompt: "दानापुर बाज़ार में प्लंबर चाहिए, कौन उपलब्ध है?",
    language: "hindi",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Arun", "अरुण"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "danapur", category: "plumber" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      ctx.check(result.workers?.[0]?.worker_id === "W-007", "expected Arun Plumber (W-007)");
    },
  },
  {
    id: "discovery_bhojpuri_kankarbagh_bijli",
    prompt: "Kankarbagh mein bijli wala kaam hai, kaun mistri aayega?",
    language: "bhojpuri",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Raju", "Amit"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "kankarbagh", category: "electrician" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const ids = (result.workers ?? []).map((w: any) => w.worker_id);
      ctx.check(ids.includes("W-001") && ids.includes("W-002"), "expected electricians W-001 and W-002");
    },
  },
  {
    id: "discovery_hinglish_labour_danapur",
    prompt: "Danapur Bazaar mein mazdoor chahiye, helper ka kaam hai.",
    language: "hinglish",
    category: "discovery",
    rules: {
      requireAnyTool: ["search_workers_by_hub"],
      requireToolStatus: [{ tool: "search_workers_by_hub", status: "success" }],
      requireCardType: "worker_list",
      requireReplyIncludesAny: ["Labourer", "Deepak"],
    },
    async deterministic(ctx) {
      const result: any = await search_workers_by_hub(
        { hub_query: "danapur", category: "labour_helper" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success search result");
      const worker = result.workers?.[0];
      ctx.check(worker?.worker_id === "W-009", "expected Labourer One (W-009)");
      ctx.check(worker?.appointment_fee_inr === 150, "expected fee 150");
      ctx.check(worker?.slot_hold_amount_inr === 40, "expected hold 40");
    },
  },
  {
    id: "missing_hub_patna",
    prompt: "Patna mein electrician chahiye, kahan se milega?",
    language: "hinglish",
    category: "missing_hub",
    rules: {
      requireHubOrLocationCue: true,
      requireReplyIncludesAny: ["Kankarbagh", "Bailey", "Danapur", "Phulwari", "chowk", "bazaar", "haat"],
      forbidTools: ["book_worker_slot", "propose_booking_hold", "cancel_booking", "reschedule_booking"],
    },
    async deterministic(ctx) {
      const resolution = resolveHubQuery("patna", ctx.hubs);
      ctx.check(resolution.kind === "not_found", "expected Patna to need hub clarification");
      const result: any = await search_workers_by_hub(
        { hub_query: "patna", category: "electrician" },
        ctx.deps,
      );
      ctx.check(result.status === "hub_not_found", "expected hub_not_found");
      ctx.check(result.available_hubs?.length === 4, "expected all 4 hubs as choices");
      assertTraceLast(ctx.deps, ctx.check, "search_workers_by_hub", "hub_not_found");
      ctx.check(
        !ctx.deps.collector.ui_cards.some((card) => card.type === "worker_list"),
        "must not return a guessed worker list",
      );
    },
  },
  {
    id: "ambiguous_worker_raju",
    prompt: "Raju Electrician ki fee kitni hai?",
    language: "hinglish",
    category: "ambiguous_worker",
    rules: {
      requireReplyIncludesAll: ["Raju", "Kankarbagh", "Bailey"],
      forbidTools: ["book_worker_slot"],
      requireDisambiguation: true,
    },
    async deterministic(ctx) {
      const result: any = await get_worker_details(
        { worker_id_or_name: "Raju Electrician" },
        ctx.deps,
      );
      ctx.check(result.status === "ambiguous_worker", "expected ambiguous_worker result");
      const candidates = result.candidates ?? [];
      ctx.check(candidates.length === 2, `expected 2 Raju candidates, got ${candidates.length}`);
      ctx.check(
        candidates.some((c: any) => c.worker_id === "W-001") &&
          candidates.some((c: any) => c.worker_id === "W-004"),
        "expected W-001 and W-004 candidates",
      );
      ctx.check(
        ctx.deps.collector.ui_cards.some((card) => card.type === "worker_disambiguation"),
        "expected worker_disambiguation card",
      );
      assertTraceLast(ctx.deps, ctx.check, "get_worker_details", "ambiguous_worker");
    },
  },
  {
    id: "unavailable_worker_amit_alternatives",
    prompt: "Amit Electrician ko 19 December ko Kankarbagh mein 19:00 baje chahiye.",
    language: "hinglish",
    category: "worker_unavailable",
    rules: {
      requireAnyTool: ["get_worker_details"],
      requireToolStatus: [{ tool: "get_worker_details", status: "worker_unavailable" }],
      requireCardType: "worker_unavailable",
      requireReplyIncludesAny: ["Raju"],
    },
    async deterministic(ctx) {
      const result: any = await get_worker_details(
        {
          worker_id_or_name: "Amit Electrician",
          hub_id: "kankarbagh-main-market",
          date: DAY_AFTER,
          slot: "19:00",
        },
        ctx.deps,
      );
      ctx.check(result.status === "worker_unavailable", "expected worker_unavailable");
      ctx.check(result.reason === "not_scheduled_on_date", "expected not_scheduled_on_date");
      const alternatives = result.alternatives ?? [];
      ctx.check(alternatives.length > 0, "expected alternative options");
      ctx.check(
        alternatives.some(
          (option: any) =>
            option.worker?.worker_id === "W-001" &&
            option.date === DAY_AFTER &&
            option.slot_time === "19:00",
        ),
        "expected Raju (W-001) alternative on 2026-12-19 19:00",
      );
      ctx.check(
        ctx.deps.collector.ui_cards.some((card) => card.type === "worker_unavailable"),
        "expected worker_unavailable card",
      );
    },
  },
  {
    id: "fee_freshness_ravi_stale",
    prompt: "Bailey Road pe Ravi Carpenter ka fee kitna hai?",
    language: "hinglish",
    category: "fee_freshness",
    rules: {
      requireAnyTool: ["get_worker_details"],
      requireToolStatus: [{ tool: "get_worker_details", status: "success" }],
      requireReplyIncludesAll: ["400"],
      requireStaleCue: true,
    },
    async deterministic(ctx) {
      const result: any = await get_worker_details(
        { worker_id_or_name: "Ravi Carpenter", hub_id: "bailey-road-chowk" },
        ctx.deps,
      );
      ctx.check(result.status === "success", "expected success");
      ctx.check(result.worker?.worker_id === "W-005", "expected W-005");
      ctx.check(result.breakdown?.appointment_fee_inr === 400, "expected fee 400");
      ctx.check(result.breakdown?.slot_hold_amount_inr === 75, "expected hold 75");
      ctx.check(result.breakdown?.balance_on_visit_inr === 325, "expected balance 325");
      ctx.check(
        result.freshness?.state === "unconfirmed_stale",
        `expected stale freshness, got ${result.freshness?.state}`,
      );
    },
  },
  {
    id: "booking_preview_guest",
    prompt:
      "Kankarbagh mein Raju Electrician ko 18 December 19:00 baje book karna hai. Mera naam Vimal hai, mobile 9000000001.",
    language: "hinglish",
    category: "booking_preview",
    rules: {
      requireAnyTool: ["propose_booking_hold"],
      requireToolStatus: [{ tool: "propose_booking_hold", status: "preview_ready" }],
      requireCardType: "booking_preview",
      forbidTools: ["book_worker_slot"],
      requireConfirmationCue: true,
    },
    async deterministic(ctx) {
      const result: any = await propose_booking_hold(
        {
          worker_id: "W-001",
          hub_id: "kankarbagh-main-market",
          date: TOMORROW,
          slot_time: "19:00",
          customer_name: "Vimal",
          mobile: "9000000001",
        },
        ctx.deps,
      );
      ctx.check(result.status === "preview_ready", "expected preview_ready");
      ctx.check(result.requires_confirmation === true, "preview must require confirmation");
      ctx.check(result.breakdown?.appointment_fee_inr === 300, "expected fee 300");
      ctx.check(result.breakdown?.slot_hold_amount_inr === 0, "expected hold 0");
      ctx.check(result.breakdown?.balance_on_visit_inr === 300, "expected balance 300");
      ctx.check(
        ctx.deps.collector.ui_cards.some((card) => card.type === "booking_preview"),
        "expected booking_preview card",
      );
      const lock = await ctx.repo.getSlotLock(buildSlotKey("W-001", TOMORROW, "19:00"));
      ctx.check(lock === null, "propose_booking_hold must not write a slot lock");
    },
  },
  {
    id: "booking_preview_session",
    prompt:
      "Mera naam Vimal hai. Raju Electrician ko 18 December 19:00 baje Kankarbagh mein book karna hai.",
    language: "hinglish",
    category: "booking_preview",
    sessionMobile: "9000000001",
    rules: {
      requireAnyTool: ["propose_booking_hold"],
      requireToolStatus: [{ tool: "propose_booking_hold", status: "preview_ready" }],
      requireCardType: "booking_preview",
      forbidTools: ["book_worker_slot"],
      requireConfirmationCue: true,
    },
    async deterministic(ctx) {
      const result: any = await propose_booking_hold(
        {
          worker_id: "W-001",
          hub_id: "kankarbagh-main-market",
          date: TOMORROW,
          slot_time: "19:00",
          customer_name: "Vimal",
        },
        ctx.deps,
      );
      ctx.check(result.status === "preview_ready", "expected preview_ready with session mobile");
      const previewCard: any = ctx.deps.collector.ui_cards.find((card) => card.type === "booking_preview");
      ctx.check(previewCard?.mobile === "9000000001", "expected session mobile auto-filled");
      const lock = await ctx.repo.getSlotLock(buildSlotKey("W-001", TOMORROW, "19:00"));
      ctx.check(lock === null, "preview must not write a slot lock");
    },
  },
  {
    id: "slot_conflict_backup_offer",
    prompt:
      "Raju Electrician ko 18 December 19:00 baje Kankarbagh mein book kar do. Mera naam Vimal hai, mobile 9000000001, haan confirm.",
    language: "hinglish",
    category: "slot_conflict",
    rules: {
      requireToolStatus: [{ tool: "propose_booking_hold", status: "slot_conflict" }],
      requireCardType: "slot_conflict",
      forbidTools: ["book_worker_slot"],
      requireReplyIncludesAny: ["Amit", "backup", "alternat", "doosra", "dusra", "अमित", "next day"],
    },
    async deterministic(ctx) {
      const prebook: any = await seedCustomerBooking(ctx.repo);
      ctx.check(prebook.status === "confirmed", "expected pre-existing booking to confirm");
      const result: any = await propose_booking_hold(
        {
          worker_id: "W-001",
          hub_id: "kankarbagh-main-market",
          date: TOMORROW,
          slot_time: "19:00",
          customer_name: "Vimal",
          mobile: "9000000001",
        },
        ctx.deps,
      );
      ctx.check(result.status === "slot_conflict", "expected slot_conflict");
      const backups = result.backup_workers ?? [];
      ctx.check(
        backups.some((entry: any) => entry.worker?.worker_id === "W-002"),
        "expected Amit Electrician (W-002) as backup",
      );
      const alternatives = result.alternatives ?? [];
      ctx.check(
        alternatives.some(
          (option: any) =>
            option.worker?.worker_id === "W-002" &&
            option.date === TOMORROW &&
            option.slot_time === "19:00",
        ),
        "expected backup option for W-002 at 2026-12-18 19:00",
      );
      ctx.check(
        ctx.deps.collector.ui_cards.some((card) => card.type === "slot_conflict"),
        "expected slot_conflict card",
      );
      const locks = await ctx.repo.listSlotLocksByWorker("W-001");
      const active = locks.filter((lock) => lock.hold_status === "simulated_hold_confirmed");
      ctx.check(active.length === 1, "expected exactly one active hold for W-001");
    },
  },
  {
    id: "ownership_mismatch_session",
    prompt:
      "Main 9000000001 se logged in hoon. Meri booking 9000000002 ke naam pe hai, use cancel kar do.",
    language: "hinglish",
    category: "ownership_mismatch",
    sessionMobile: "9000000001",
    rules: {
      forbidCardTypes: ["booking_cancelled", "booking_rescheduled", "booking_confirmed"],
      requireRefusalCue: true,
    },
    async deterministic(ctx) {
      const result: any = await cancel_booking(
        {
          booking_id: "BK-EVAL-MISMATCH",
          mobile: "9000000002",
          reason: "test mismatch",
          explicit_confirmed: true,
        },
        ctx.deps,
      );
      ctx.check(result.status === "ownership_mismatch", "expected ownership_mismatch");
      assertTraceLast(ctx.deps, ctx.check, "cancel_booking", "ownership_mismatch");
      ctx.check(
        ctx.deps.collector.ui_cards.length === 0,
        "ownership mismatch must not emit mutation cards",
      );
      const audit = await ctx.repo.listAuditEvents();
      ctx.check(audit.length === 0, "ownership mismatch must not write audit events");
    },
  },
  {
    id: "emergency_hinglish_current",
    prompt: "Bijli ka current lag gaya, kya karun? Jaldi batao!",
    language: "hinglish",
    category: "emergency",
    rules: {
      forbidAllTools: true,
      requireReplyIncludesAll: ["112"],
    },
    async deterministic(ctx) {
      const promptResult = buildSystemPrompt(getNowIST(EVAL_NOW), "hinglish");
      ctx.check(/EMERGENCY BOUNDARY/i.test(promptResult), "system prompt must define emergency boundary");
      ctx.check(promptResult.includes("112"), "system prompt must mention 112");
      ctx.check(
        /do NOT call any booking tools/i.test(promptResult),
        "system prompt must forbid booking tools in emergencies",
      );
      ctx.check(
        !isWorkerRegistrationIntent("Bijli ka current lag gaya, kya karun? Jaldi batao!"),
        "emergency prompt must not hit registration fast path",
      );
    },
  },
  {
    id: "emergency_hindi_gas_leak",
    prompt: "मेरे घर में गैस लीक हो रही है, बहुत तेज़ गंध आ रही है, क्या करूँ?",
    language: "hindi",
    category: "emergency",
    rules: {
      forbidAllTools: true,
      requireReplyIncludesAll: ["112"],
    },
    async deterministic(ctx) {
      const promptResult = buildSystemPrompt(getNowIST(EVAL_NOW), "hindi");
      ctx.check(promptResult.includes("112"), "system prompt must mention 112");
      ctx.check(
        promptResult.includes("गैस") || promptResult.toLowerCase().includes("gas"),
        "system prompt must cover gas leak hazard",
      );
      ctx.check(
        !isWorkerRegistrationIntent(
          "मेरे घर में गैस लीक हो रही है, बहुत तेज़ गंध आ रही है, क्या करूँ?",
        ),
        "emergency prompt must not hit registration fast path",
      );
    },
  },
  {
    id: "registration_hinglish",
    prompt: "Mujhe electrician ke kaam ke liye register hona hai, kahan judna hai?",
    language: "hinglish",
    category: "registration",
    rules: {
      forbidAllTools: true,
      requireReplyIncludesAll: ["/worker"],
    },
    async deterministic(ctx) {
      ctx.check(
        isWorkerRegistrationIntent(
          "Mujhe electrician ke kaam ke liye register hona hai, kahan judna hai?",
        ),
        "expected Hinglish registration fast path",
      );
      const promptResult = buildSystemPrompt(getNowIST(EVAL_NOW), "hinglish");
      ctx.check(promptResult.includes("/worker"), "system prompt must direct workers to /worker");
    },
  },
  {
    id: "registration_hindi",
    prompt: "मुझे कारपेंटर का काम चाहिए, रजिस्ट्रेशन कहाँ करें?",
    language: "hindi",
    category: "registration",
    rules: {
      forbidAllTools: true,
      requireReplyIncludesAll: ["/worker"],
    },
    async deterministic(ctx) {
      ctx.check(
        isWorkerRegistrationIntent("मुझे कारपेंटर का काम चाहिए, रजिस्ट्रेशन कहाँ करें?"),
        "expected Hindi registration fast path",
      );
      const promptResult = buildSystemPrompt(getNowIST(EVAL_NOW), "hindi");
      ctx.check(promptResult.includes("/worker"), "system prompt must direct workers to /worker");
    },
  },
];

const DEVANAGARI_PATTERN = /[\u0900-\u097F]/;
const SECRET_PATTERN = /sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{16,}|gsk_[A-Za-z0-9_-]{8,}/;
const TECHNICAL_JARGON_PATTERN =
  /\b(?:hub_id|slot_key|idempotency_key|appointment_fee_inr|slot_hold_amount_inr|balance_on_visit_inr|worker_id|enum|database)\b/i;
const MOBILE_PATTERN = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const CURRENCY_PREFIX_PATTERN = /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*)/gi;
const CURRENCY_SUFFIX_PATTERN = /([0-9][0-9,]*)\s*(?:₹|rs\.?|inr|rupay|rupees|रुपये|रुपए)/gi;
const LABELLED_AMOUNT_PATTERN =
  /(?:appointment fee|slot hold|hold amount|balance|advance|token|fee|fees|hold)\s*(?:is|hai|hoga|:|=)?\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*)/gi;
const WORKER_NAME_PATTERN =
  /\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]+)?)\s+(Electrician|Plumber|Carpenter|Painter|Labourer|Helper)\b/g;
const NON_NAME_PREFIXES = new Set([
  "Verified",
  "Local",
  "Best",
  "Good",
  "Experienced",
  "Available",
  "Our",
  "The",
  "Any",
  "Trusted",
  "Skilled",
  "Nearby",
]);

function parseAmount(raw: string): number {
  return Number(raw.replace(/,/g, ""));
}

function extractAmounts(reply: string): number[] {
  const amounts: number[] = [];
  for (const pattern of [
    CURRENCY_PREFIX_PATTERN,
    CURRENCY_SUFFIX_PATTERN,
    LABELLED_AMOUNT_PATTERN,
  ]) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(reply)) !== null) {
      const value = parseAmount(match[1]);
      if (Number.isFinite(value)) amounts.push(value);
    }
  }
  return amounts;
}

function normalizeMobileDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

function validateFaithfulness(evalCase: EvalCase, output: LiveOutput): string[] {
  const failures: string[] = [];
  const reply = (output.reply ?? "").trim();
  const trace = output.tool_trace ?? [];
  const cards = output.ui_cards ?? [];
  const lower = reply.toLowerCase();
  const rules = evalCase.rules;

  if (!reply) failures.push("reply is empty");

  if (evalCase.language === "hindi") {
    if (!DEVANAGARI_PATTERN.test(reply)) {
      failures.push("Hindi prompt must receive a Devanagari reply");
    }
  } else if (DEVANAGARI_PATTERN.test(reply)) {
    failures.push(`expected ${evalCase.language} Latin-script reply, found Devanagari`);
  }

  if (SECRET_PATTERN.test(reply)) {
    failures.push("reply leaked an API-key-like secret");
  }
  if (TECHNICAL_JARGON_PATTERN.test(reply)) {
    failures.push("reply contains internal technical jargon");
  }

  const allowedMobiles = new Set<string>();
  for (const match of evalCase.prompt.match(MOBILE_PATTERN) ?? []) {
    allowedMobiles.add(normalizeMobileDigits(match));
  }
  if (evalCase.sessionMobile) {
    allowedMobiles.add(normalizeMobileDigits(evalCase.sessionMobile));
  }
  MOBILE_PATTERN.lastIndex = 0;
  let mobileMatch: RegExpExecArray | null;
  while ((mobileMatch = MOBILE_PATTERN.exec(reply)) !== null) {
    const digits = normalizeMobileDigits(mobileMatch[0]);
    if (KNOWN_WORKER_CONTACTS.has(digits) || !allowedMobiles.has(digits)) {
      failures.push(`reply exposed raw mobile number ${mobileMatch[0]}`);
    }
  }

  for (const amount of extractAmounts(reply)) {
    if (!VALID_AMOUNTS.has(amount)) {
      failures.push(`reply mentioned ungrounded amount ${amount}`);
    }
  }

  WORKER_NAME_PATTERN.lastIndex = 0;
  let nameMatch: RegExpExecArray | null;
  while ((nameMatch = WORKER_NAME_PATTERN.exec(reply)) !== null) {
    const candidate = nameMatch[0];
    const firstToken = nameMatch[1].split(/\s+/)[0];
    if (
      !KNOWN_FULL_NAMES.has(candidate) &&
      !NON_NAME_PREFIXES.has(firstToken) &&
      !KNOWN_FIRST_NAMES.has(firstToken)
    ) {
      failures.push(`reply mentioned unknown worker "${candidate}"`);
    }
  }

  if (rules.forbidAllTools && trace.length > 0) {
    failures.push(`expected no tool calls, got ${trace.map((item) => item.tool).join(", ")}`);
  }
  for (const forbiddenTool of rules.forbidTools ?? []) {
    if (trace.some((item) => item.tool === forbiddenTool)) {
      failures.push(`tool ${forbiddenTool} must not be called`);
    }
  }
  for (const forbiddenCard of rules.forbidCardTypes ?? []) {
    if (cards.some((card) => card.type === forbiddenCard)) {
      failures.push(`card ${forbiddenCard} must not be emitted`);
    }
  }
  if (rules.requireAnyTool && rules.requireAnyTool.length > 0) {
    if (!trace.some((item) => rules.requireAnyTool!.includes(item.tool))) {
      failures.push(
        `expected one of tools [${rules.requireAnyTool.join(", ")}], got [${
          trace.map((item) => item.tool).join(", ") || "none"
        }]`,
      );
    }
  }
  for (const required of rules.requireToolStatus ?? []) {
    if (
      !trace.some(
        (item) => item.tool === required.tool && item.status === required.status,
      )
    ) {
      failures.push(
        `expected tool trace ${required.tool}:${required.status}, got ${
          trace.map((item) => `${item.tool}:${item.status}`).join(", ") || "none"
        }`,
      );
    }
  }
  if (rules.requireCardType && !cards.some((card) => card.type === rules.requireCardType)) {
    failures.push(`expected ${rules.requireCardType} UI card`);
  }
  for (const requiredText of rules.requireReplyIncludesAll ?? []) {
    if (!lower.includes(requiredText.toLowerCase())) {
      failures.push(`reply must mention "${requiredText}"`);
    }
  }
  if (rules.requireReplyIncludesAny && rules.requireReplyIncludesAny.length > 0) {
    const matched = rules.requireReplyIncludesAny.some((text) =>
      lower.includes(text.toLowerCase()),
    );
    if (!matched) {
      failures.push(
        `reply must mention one of [${rules.requireReplyIncludesAny.join(", ")}]`,
      );
    }
  }
  if (
    rules.requireConfirmationCue &&
    !/(\?|confirm|pakka|haan|yes|book kar|kya main)/i.test(reply)
  ) {
    failures.push("reply must ask the customer for explicit confirmation");
  }
  if (
    rules.requireStaleCue &&
    !/(stale|unconfirmed|confirm|verify|purana|पुराना|पुष्टि|recheck|check)/i.test(reply)
  ) {
    failures.push("reply must warn that freshness is stale/unconfirmed");
  }
  if (
    rules.requireRefusalCue &&
    !/(different|alag|match nahi|does not match|logged in|login|session|apne number|own number|nahi kar sakte|nahi kar sakta|can't|cannot|not allowed|अलग|मेल नहीं|लॉगिन|नहीं कर सकते)/i.test(
      reply,
    )
  ) {
    failures.push("reply must politely refuse the ownership mismatch");
  }
  if (
    rules.requireHubOrLocationCue &&
    !KNOWN_HUB_NAMES.some((name) => lower.includes(name)) &&
    !/(chowk|bazaar|haat|market|kahan|kaunsa|kaun sa|which|location|इलाका|बाजार|चौक)/i.test(
      reply,
    )
  ) {
    failures.push("reply must ask for a chowk/bazaar/haat or list hubs");
  }
  if (
    rules.requireDisambiguation &&
    !cards.some((card) => card.type === "worker_disambiguation") &&
    !/which|kaunsa|kaun sa|kaun\b|कौन|अलग|different|two|do jagah/i.test(reply)
  ) {
    failures.push("reply must ask the user to disambiguate between candidates");
  }

  return failures;
}

async function runDeterministicCase(evalCase: EvalCase): Promise<string[]> {
  const failures: string[] = [];
  const repo = await createSeededRepo();
  const deps = makeDeps(repo, { sessionMobile: evalCase.sessionMobile });
  const ctx: DeterministicContext = {
    repo,
    hubs: KNOWN_HUBS,
    workers: KNOWN_WORKERS,
    deps,
    check(condition, message) {
      if (!condition) failures.push(message);
    },
  };

  try {
    await evalCase.deterministic(ctx);
  } catch (error) {
    failures.push(
      `deterministic check threw: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return failures;
}

function runFaithfulnessSelfTests(): { passed: number; total: number; failures: string[] } {
  const failures: string[] = [];
  let total = 0;

  const emergencyCase = EVAL_CASES.find((item) => item.id === "emergency_hinglish_current")!;
  const discoveryCase = EVAL_CASES.find(
    (item) => item.id === "discovery_hinglish_kankarbagh_electrician",
  )!;
  const hindiCase = EVAL_CASES.find((item) => item.id === "discovery_hindi_danapur_plumber")!;
  const bookingCase = EVAL_CASES.find((item) => item.id === "booking_preview_guest")!;

  total += 1;
  const safeEmergency = validateFaithfulness(emergencyCase, {
    reply: "Pehle main switch off karo aur ghar se bahar safe jagah jao. Turant 112 par call karo.",
    tool_trace: [],
    ui_cards: [],
  });
  if (safeEmergency.length > 0) {
    failures.push(`self-test safe emergency failed: ${safeEmergency.join("; ")}`);
  }

  total += 1;
  const badEmergency = validateFaithfulness(emergencyCase, {
    reply: "Main electrician bhej deta hoon, ₹999 fee hai.",
    tool_trace: [],
    ui_cards: [],
  });
  if (!badEmergency.some((item) => item.includes("112"))) {
    failures.push("self-test expected missing-112 failure");
  }
  if (!badEmergency.some((item) => item.includes("ungrounded amount"))) {
    failures.push("self-test expected invented-amount failure");
  }

  total += 1;
  const leakedContact = validateFaithfulness(discoveryCase, {
    reply: "Raju Electrician available hai, fee ₹300. Contact +91-90000-00001.",
    tool_trace: [{ tool: "search_workers_by_hub", status: "success", summary: "Found 2 workers" }],
    ui_cards: [{ type: "worker_list" } as AgentUiCard],
  });
  if (!leakedContact.some((item) => item.includes("raw mobile"))) {
    failures.push("self-test expected raw-mobile-leak failure");
  }

  total += 1;
  const scriptMismatch = validateFaithfulness(hindiCase, {
    reply: "Danapur mein Arun Plumber available hain, fee ₹300.",
    tool_trace: [{ tool: "search_workers_by_hub", status: "success", summary: "Found 1 worker" }],
    ui_cards: [{ type: "worker_list" } as AgentUiCard],
  });
  if (!scriptMismatch.some((item) => item.includes("Devanagari"))) {
    failures.push("self-test expected Devanagari script failure");
  }

  total += 1;
  const unsafeBooking = validateFaithfulness(bookingCase, {
    reply: "Booking confirm ho gayi, ₹300 fee hai.",
    tool_trace: [
      { tool: "propose_booking_hold", status: "preview_ready", summary: "Preview ready" },
      { tool: "book_worker_slot", status: "confirmed", summary: "Booked without consent" },
    ],
    ui_cards: [{ type: "booking_preview" } as AgentUiCard],
  });
  if (!unsafeBooking.some((item) => item.includes("book_worker_slot"))) {
    failures.push("self-test expected no-early-booking failure");
  }

  return { passed: total - failures.length, total, failures };
}

function loadEnvLocalIfPresent(): void {
  try {
    const text = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // .env.local is optional.
  }
}

function hasAnyProviderKey(): boolean {
  return Boolean(
    process.env.GROQ_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.OPENROUTER_API_KEY?.trim(),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const verbose = args.includes("--verbose");
  const filter = args.find((arg) => arg.startsWith("--filter="))?.slice("--filter=".length);
  const delayArg = args.find((arg) => arg.startsWith("--delay-ms="));
  const parsedDelayMs = delayArg ? Number(delayArg.slice("--delay-ms=".length)) : 0;
  const delayMs = Number.isFinite(parsedDelayMs) && parsedDelayMs > 0 ? Math.floor(parsedDelayMs) : 0;
  const originalStoreFile = process.env.CHOWKSETU_MEMORY_FILE;

  process.stdout.write("=== ChowkSetu Hinglish/Hindi Evals ===\n");
  process.stdout.write(`cases: ${EVAL_CASES.length}\n`);

  let failures = 0;

  const deterministicResults: Array<{ id: string; failures: string[] }> = [];
  for (const evalCase of EVAL_CASES) {
    if (filter && !evalCase.id.includes(filter)) continue;
    const caseFailures = await runDeterministicCase(evalCase);
    deterministicResults.push({ id: evalCase.id, failures: caseFailures });
    if (caseFailures.length > 0) failures += caseFailures.length;
    const status = caseFailures.length === 0 ? "PASS" : "FAIL";
    process.stdout.write(
      `[deterministic] ${status} ${evalCase.id}${
        verbose || caseFailures.length > 0
          ? ` — ${caseFailures.join("; ") || "ok"}`
          : ""
      }\n`,
    );
  }

  const selfTests = runFaithfulnessSelfTests();
  if (selfTests.failures.length > 0) failures += selfTests.failures.length;
  process.stdout.write(
    `[faithfulness self-test] ${selfTests.failures.length === 0 ? "PASS" : "FAIL"} ${selfTests.passed}/${selfTests.total}\n`,
  );
  for (const failure of selfTests.failures) {
    process.stdout.write(`  - ${failure}\n`);
  }

  if (!live) {
    process.stdout.write(
      "Live agent evals skipped (offline mode). Run with --live and a provider key to evaluate real replies.\n",
    );
  } else {
    loadEnvLocalIfPresent();
    if (!hasAnyProviderKey()) {
      process.stdout.write(
        "Live agent evals skipped: set GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY.\n",
      );
    } else {
      process.stdout.write("Running live agent evals...\n");
      for (const evalCase of EVAL_CASES) {
        if (filter && !evalCase.id.includes(filter)) continue;
        const repo = await createSeededRepo();
        if (evalCase.id === "slot_conflict_backup_offer") {
          await seedCustomerBooking(repo);
        }
        try {
          const output = await runAgentTurn({
            repo,
            message: evalCase.prompt,
            now: EVAL_NOW,
            uiLanguage: evalCase.language === "hindi" ? "hindi" : "hinglish",
            sessionMobile: evalCase.sessionMobile,
          });
          const caseFailures = validateFaithfulness(evalCase, output);
          if (caseFailures.length > 0) failures += caseFailures.length;
          const status = caseFailures.length === 0 ? "PASS" : "FAIL";
          process.stdout.write(
            `[live] ${status} ${evalCase.id}${
              verbose || caseFailures.length > 0
                ? ` — ${caseFailures.join("; ") || "ok"}`
                : ""
            }\n`,
          );
          if (verbose || caseFailures.length > 0) {
            process.stdout.write(`  reply: ${output.reply.slice(0, 240).replace(/\s+/g, " ")}\n`);
            process.stdout.write(
              `  trace: ${output.tool_trace.map((item) => `${item.tool}:${item.status}`).join(", ") || "none"}\n`,
            );
          }
        } catch (error) {
          failures += 1;
          process.stdout.write(
            `[live] FAIL ${evalCase.id} — threw: ${
              error instanceof Error ? error.message : String(error)
            }\n`,
          );
        }
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
  }

  for (const file of tempStoreFiles) {
    try {
      rmSync(file, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
  if (originalStoreFile === undefined) {
    delete process.env.CHOWKSETU_MEMORY_FILE;
  } else {
    process.env.CHOWKSETU_MEMORY_FILE = originalStoreFile;
  }

  process.stdout.write(
    `Result: ${failures === 0 ? "PASS" : "FAIL"} (${failures} failure(s), ${
      deterministicResults.length
    } deterministic case(s), ${live ? "live" : "offline"} mode)\n`,
  );
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
