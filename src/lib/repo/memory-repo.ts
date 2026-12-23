import { readFile, writeFile, rename, mkdir, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import type {
  AuditEvent,
  ChowkSetuRepository,
  MarketHub,
  SlotLock,
  WorkerProfile,
} from "./types";
import { applyHubGeoDefaults, SlotLockSchema } from "../schemas";
import { isSlotLockActive } from "../slot-lock";
import { normalizeIndianMobile } from "../mobile";

const HUB_PREFIX = "HUB#";
const WRK_PREFIX = "WRK#";
const SLK_PREFIX = "SLK#";
const BOOKING_PREFIX = "BKG#";
const AUDIT_PREFIX = "AUDIT#";

let queued = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const previous = queued;
  queued = gate;
  return previous.then(fn).finally(release);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function resolveStoreFile(): string | null {
  const explicit = process.env.CHOWKSETU_MEMORY_FILE;
  if (explicit) return explicit;
  if (process.env.NODE_ENV === "test") return null;
  return join(process.cwd(), ".data", "chowksetu-store.json");
}

async function readStoreFile(filePath: string): Promise<Map<string, unknown>> {
  const map = new Map<string, unknown>();
  try {
    const data = await readFile(filePath, "utf8");
    const obj = JSON.parse(data);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      for (const [key, value] of Object.entries(obj)) {
        map.set(key, value);
      }
    }
  } catch {
    // missing or invalid file -> start empty
  }
  return map;
}

async function writeStoreFile(
  filePath: string,
  store: Map<string, unknown>,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  const serializable = Object.fromEntries(store);
  await writeFile(tmp, JSON.stringify(serializable, null, 2), "utf8");
  try {
    await rm(filePath, { force: true });
  } catch {
    // ignore if target does not exist
  }
  await rename(tmp, filePath);
}

export function createMemoryRepository(
  options?: { loadFromFile?: boolean },
): ChowkSetuRepository {
  const store = new Map<string, unknown>();
  const storeFile = resolveStoreFile();
  const loadFromFile = options?.loadFromFile ?? true;
  let loadPromise: Promise<void> | null = null;

  async function ensureLoaded(): Promise<void> {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      if (!storeFile || !loadFromFile) return;
      const loaded = await readStoreFile(storeFile);
      for (const [key, value] of loaded) {
        store.set(key, value);
      }
    })();
    return loadPromise;
  }

  async function persist(): Promise<void> {
    if (!storeFile) return;
    await writeStoreFile(storeFile, store);
  }

  return {
    async listHubs(): Promise<MarketHub[]> {
      await ensureLoaded();
      const hubs: MarketHub[] = [];
      for (const [key, value] of store) {
        if (key.startsWith(HUB_PREFIX)) {
          hubs.push(clone(value as MarketHub));
        }
      }
      return hubs;
    },

    async getHub(hubId: string): Promise<MarketHub | null> {
      await ensureLoaded();
      const value = store.get(`${HUB_PREFIX}${hubId}`);
      if (!value) return null;
      return clone(value as MarketHub);
    },

    async putHub(hub: MarketHub): Promise<void> {
      await ensureLoaded();
      store.set(`${HUB_PREFIX}${hub.hub_id}`, clone(applyHubGeoDefaults(hub)));
      await persist();
    },

    async listWorkersByHub(hubId: string): Promise<WorkerProfile[]> {
      await ensureLoaded();
      const workers: WorkerProfile[] = [];
      for (const [key, value] of store) {
        if (!key.startsWith(WRK_PREFIX)) continue;
        const worker = value as WorkerProfile;
        if (worker.hub_id === hubId) workers.push(clone(worker));
      }
      return workers;
    },

    async listAllWorkers(): Promise<WorkerProfile[]> {
      await ensureLoaded();
      const workers: WorkerProfile[] = [];
      for (const [key, value] of store) {
        if (key.startsWith(WRK_PREFIX)) {
          workers.push(clone(value as WorkerProfile));
        }
      }
      return workers;
    },

    async getWorker(hubId: string, workerId: string): Promise<WorkerProfile | null> {
      await ensureLoaded();
      const value = store.get(`${WRK_PREFIX}${hubId}#${workerId}`);
      if (!value) return null;
      return clone(value as WorkerProfile);
    },

    async putWorker(worker: WorkerProfile): Promise<void> {
      await ensureLoaded();
      store.set(
        `${WRK_PREFIX}${worker.hub_id}#${worker.worker_id}`,
        clone(worker),
      );
      await persist();
    },

    async updateWorkerStatus(
      hubId: string,
      workerId: string,
      status: WorkerProfile["status"],
      confirmedAt?: string,
    ): Promise<void> {
      await ensureLoaded();
      const existing = await this.getWorker(hubId, workerId);
      if (!existing) return;
      const updated: WorkerProfile = {
        ...existing,
        status,
        ...(confirmedAt ? { last_confirmed_at: confirmedAt } : {}),
      };
      await this.putWorker(updated);
    },

    async getSlotLock(slotKey: string): Promise<SlotLock | null> {
      await ensureLoaded();
      const value = store.get(`${SLK_PREFIX}${slotKey}`);
      if (!value) return null;
      const lock = value as SlotLock;
      if (lock.slot_key.startsWith(AUDIT_PREFIX)) return null;
      return clone(lock);
    },

    async getSlotLockByBookingId(bookingId: string): Promise<SlotLock | null> {
      await ensureLoaded();
      const archived = store.get(`${BOOKING_PREFIX}${bookingId}`);
      if (archived) return clone(archived as SlotLock);
      for (const [key, value] of store) {
        if (!key.startsWith(SLK_PREFIX)) continue;
        const lock = value as SlotLock;
        if (lock.slot_key.startsWith(AUDIT_PREFIX)) continue;
        if (lock.booking_id === bookingId) return clone(lock);
      }
      return null;
    },

    async listSlotLocksByWorker(workerId: string): Promise<SlotLock[]> {
      await ensureLoaded();
      const locks: SlotLock[] = [];
      for (const [key, value] of store) {
        if (!key.startsWith(SLK_PREFIX)) continue;
        const lock = value as SlotLock;
        if (lock.worker_id === workerId) locks.push(clone(lock));
      }
      return locks;
    },

    async listSlotLocksByHub(hubId: string): Promise<SlotLock[]> {
      await ensureLoaded();
      const locks: SlotLock[] = [];
      for (const [key, value] of store) {
        if (!key.startsWith(SLK_PREFIX)) continue;
        const lock = value as SlotLock;
        if (lock.hub_id === hubId) locks.push(clone(lock));
      }
      return locks;
    },

    async listSlotLocksByMobile(mobile: string): Promise<SlotLock[]> {
      await ensureLoaded();
      const input = normalizeIndianMobile(mobile);
      if (!input.ok) return [];
      const locks: SlotLock[] = [];
      for (const [key, value] of store) {
        if (!key.startsWith(SLK_PREFIX)) continue;
        const lock = value as SlotLock;
        const normalized = normalizeIndianMobile(lock.mobile);
        if (normalized.ok && normalized.mobile === input.mobile) locks.push(clone(lock));
      }
      return locks;
    },

    async putSlotLockAtomic(
      lock: SlotLock,
      nowMs?: number,
    ): Promise<{ inserted: true } | { inserted: false }> {
      return serialize(async () => {
        await ensureLoaded();
        const key = `${SLK_PREFIX}${lock.slot_key}`;
        const existing = store.get(key);
        if (existing) {
          const parsed = SlotLockSchema.safeParse(existing);
          if (!parsed.success) return { inserted: false } as const;

          const transactionTime = Date.parse(lock.created_at);
          const referenceTime = typeof nowMs === "number" && Number.isFinite(nowMs)
            ? nowMs
            : Number.isFinite(transactionTime)
              ? transactionTime
              : Date.now();
          if (isSlotLockActive(parsed.data, referenceTime)) {
            return { inserted: false } as const;
          }

          store.set(`${BOOKING_PREFIX}${parsed.data.booking_id}`, clone(parsed.data));
        }
        store.set(key, clone(lock));
        await persist();
        return { inserted: true } as const;
      });
    },

    async updateSlotLockStatus(
      slotKey: string,
      holdStatus: SlotLock["hold_status"],
    ): Promise<void> {
      await ensureLoaded();
      const existing = await this.getSlotLock(slotKey);
      if (!existing) return;
      const updated: SlotLock = { ...existing, hold_status: holdStatus };
      store.set(`${SLK_PREFIX}${slotKey}`, clone(updated));
      await persist();
    },

    async updateSlotLock(
      slotKey: string,
      patch: Partial<Pick<SlotLock, "hold_status" | "cancelled_at" | "cancelled_reason">>,
    ): Promise<void> {
      await ensureLoaded();
      const existing = await this.getSlotLock(slotKey);
      if (!existing) return;
      const updated: SlotLock = { ...existing, ...patch };
      store.set(`${SLK_PREFIX}${slotKey}`, clone(updated));
      await persist();
    },

    async appendAuditEvent(event: AuditEvent): Promise<void> {
      await ensureLoaded();
      const slotKey = `${AUDIT_PREFIX}${event.created_at}#${event.audit_id}`;
      const item: AuditEvent & { slot_key: string; record_type: "audit" } = {
        slot_key: slotKey,
        record_type: "audit",
        ...clone(event),
      };
      store.set(slotKey, item);
      await persist();
    },

    async listAuditEvents(limit = 50): Promise<AuditEvent[]> {
      await ensureLoaded();
      const events: AuditEvent[] = [];
      for (const [key, value] of store) {
        if (!key.startsWith(AUDIT_PREFIX)) continue;
        const event = value as AuditEvent & { slot_key: string; record_type: string };
        if (event.record_type !== "audit") continue;
        events.push(clone(event) as AuditEvent);
      }
      events.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
      return events.slice(0, limit);
    },
  };
}
