import type {
  HoldStatus,
  MarketHub,
  SlotLock,
  WorkerProfile,
  WorkerStatus,
} from "../schemas";

export type { MarketHub, SlotLock, WorkerProfile, HoldStatus, WorkerStatus };

export type AuditEvent = {
  audit_id: string;
  event_type:
    | "slot_confirmed"
    | "idempotent_replay"
    | "slot_conflict"
    | "worker_unavailable_ripple"
    | "worker_registered"
    | "hub_created"
    | "booking_cancelled"
    | "booking_rescheduled"
    | "slot_expired";
  hub_id: string;
  worker_id?: string;
  slot_key?: string;
  booking_id?: string;
  summary: string;
  details?: Record<string, unknown>;
  created_at: string;
};

export interface ChowkSetuRepository {
  listHubs(): Promise<MarketHub[]>;
  getHub(hubId: string): Promise<MarketHub | null>;
  putHub(hub: MarketHub): Promise<void>;
  listWorkersByHub(hubId: string): Promise<WorkerProfile[]>;
  listAllWorkers(): Promise<WorkerProfile[]>;
  getWorker(hubId: string, workerId: string): Promise<WorkerProfile | null>;
  putWorker(worker: WorkerProfile): Promise<void>;
  updateWorkerStatus(
    hubId: string,
    workerId: string,
    status: WorkerStatus,
    confirmedAt?: string,
  ): Promise<void>;
  getSlotLock(slotKey: string): Promise<SlotLock | null>;
  getSlotLockByBookingId(bookingId: string): Promise<SlotLock | null>;
  listSlotLocksByWorker(workerId: string): Promise<SlotLock[]>;
  listSlotLocksByHub(hubId: string): Promise<SlotLock[]>;
  listSlotLocksByMobile(mobile: string): Promise<SlotLock[]>;
  putSlotLockAtomic(lock: SlotLock, nowMs?: number): Promise<{ inserted: true } | { inserted: false }>;
  updateSlotLockStatus(slotKey: string, holdStatus: HoldStatus): Promise<void>;
  updateSlotLock(slotKey: string, patch: Partial<Pick<SlotLock, "hold_status" | "cancelled_at" | "cancelled_reason">>): Promise<void>;
  appendAuditEvent(event: AuditEvent): Promise<void>;
  listAuditEvents(limit?: number): Promise<AuditEvent[]>;
}
