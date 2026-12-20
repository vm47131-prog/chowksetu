import type {
  AgentUiCard,
  ToolTraceItem,
  WorkerCardData,
  DisambiguationCandidate,
  BookingBreakdown,
} from "@/agent/tools";
import type { ChatHistoryItem } from "@/agent/index";
import type {
  AuditEvent,
  MarketHub,
  SlotLock,
  WorkerProfile,
} from "@/lib/repo/types";
import type { FreshnessStatus } from "@/lib/freshness";
import type { AlternativeOption } from "@/lib/booking-service";

export type { AlternativeOption };
export type QuickReply = { label: string; message: string };

export type RaceDemoTarget = {
  hub_id: string;
  worker_id: string;
  date: string;
  slot_time: string;
};

export type BackupEntry = {
  worker: WorkerProfile;
  freshness: FreshnessStatus;
  breakdown: BookingBreakdown;
};

export type EnrichedWorker = WorkerProfile & {
  hub_display_name: string;
  freshness: FreshnessStatus;
  breakdown: BookingBreakdown;
  locked_slots: Array<{
    date: string;
    slot_time: string;
    slot_key: string;
  }>;
};

export type HubOpsResponse = {
  backend_mode: string;
  stale_threshold_hours: number;
  hubs: MarketHub[];
  workers: Array<
    WorkerProfile & { freshness: FreshnessStatus; breakdown: BookingBreakdown }
  >;
  bookings: SlotLock[];
  cancelled_recovery: Array<{
    slot_key: string;
    booking_id: string;
    worker_id: string;
    hub_id: string;
    date: string;
    slot_time: string;
    customer_name: string;
    mobile: string;
    appointment_fee_inr: number;
    slot_hold_amount_inr: number;
    balance_on_visit_inr: number;
    idempotency_key: string;
    hold_status: string;
    created_at: string;
    backup_workers: BackupEntry[];
    whatsapp_draft: string;
  }>;
  audit_events: AuditEvent[];
};

export type HubsResponse = {
  backend_mode: string;
  hubs: MarketHub[];
  stale_threshold_hours: number;
  race_demo_target: RaceDemoTarget | null;
};

export type ResetResponse = {
  backend_mode: "memory";
  hubs_count: number;
  workers_count: number;
};

export type { MarketHub };

export type WorkersResponse = {
  workers: EnrichedWorker[];
};

export type ChatResponse = {
  backend_mode: string;
  reply: string;
  tool_trace: ToolTraceItem[];
  ui_cards: AgentUiCard[];
};

export type {
  AgentUiCard,
  ToolTraceItem,
  WorkerCardData,
  DisambiguationCandidate,
  ChatHistoryItem,
};
