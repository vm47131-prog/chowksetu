import type {
  AuditEvent,
  ChowkSetuRepository,
  HoldStatus,
  MarketHub,
  SlotLock,
  WorkerProfile,
  WorkerStatus,
} from "./types";

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export type CachingRepositoryOptions = {
  ttlMs?: number;
  now?: () => number;
  maxEntries?: number;
};

const DEFAULT_TTL_SECONDS = 30;
const DEFAULT_MAX_ENTRIES = 500;

function resolveDefaultTtlMs(): number {
  const raw = process.env.CACHE_TTL_SECONDS;
  if (!raw) return DEFAULT_TTL_SECONDS * 1000;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_TTL_SECONDS * 1000;
  return Math.floor(seconds * 1000);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Cache-aside decorator for read-heavy catalog data only.
 *
 * Hub and worker catalog reads are cached for a short TTL. Booking, slot-lock,
 * mobile, and audit reads intentionally bypass the cache so availability and
 * ownership checks always hit the source of truth.
 */
export class CachingRepository implements ChowkSetuRepository {
  private readonly inner: ChowkSetuRepository;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly cache = new Map<string, CacheEntry<unknown>>();

  constructor(inner: ChowkSetuRepository, options: CachingRepositoryOptions = {}) {
    this.inner = inner;
    this.ttlMs = options.ttlMs ?? resolveDefaultTtlMs();
    this.now = options.now ?? Date.now;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  private getCached<T>(key: string): { hit: true; value: T } | { hit: false } {
    const entry = this.cache.get(key);
    if (!entry) return { hit: false };
    if (entry.expiresAt <= this.now()) {
      this.cache.delete(key);
      return { hit: false };
    }
    return { hit: true, value: clone(entry.value as T) };
  }

  private setCached<T>(key: string, value: T): void {
    if (this.maxEntries > 0 && this.cache.size >= this.maxEntries && !this.cache.has(key)) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      value: clone(value),
      expiresAt: this.now() + this.ttlMs,
    });
  }

  invalidateCatalog(): void {
    this.cache.clear();
  }

  async listHubs(): Promise<MarketHub[]> {
    const key = "hubs:list";
    const cached = this.getCached<MarketHub[]>(key);
    if (cached.hit) return cached.value;
    const result = await this.inner.listHubs();
    this.setCached(key, result);
    return clone(result);
  }

  async getHub(hubId: string): Promise<MarketHub | null> {
    const key = `hub:${hubId}`;
    const cached = this.getCached<MarketHub | null>(key);
    if (cached.hit) return cached.value;
    const result = await this.inner.getHub(hubId);
    this.setCached(key, result);
    return result === null ? null : clone(result);
  }

  async putHub(hub: MarketHub): Promise<void> {
    await this.inner.putHub(hub);
    this.cache.delete("hubs:list");
    this.cache.delete(`hub:${hub.hub_id}`);
  }

  async listWorkersByHub(hubId: string): Promise<WorkerProfile[]> {
    const key = `workers:hub:${hubId}`;
    const cached = this.getCached<WorkerProfile[]>(key);
    if (cached.hit) return cached.value;
    const result = await this.inner.listWorkersByHub(hubId);
    this.setCached(key, result);
    return clone(result);
  }

  async listAllWorkers(): Promise<WorkerProfile[]> {
    // Intentionally uncached: only the four catalog readers listed above are cached.
    return this.inner.listAllWorkers();
  }

  async getWorker(hubId: string, workerId: string): Promise<WorkerProfile | null> {
    const key = `worker:${hubId}:${workerId}`;
    const cached = this.getCached<WorkerProfile | null>(key);
    if (cached.hit) return cached.value;
    const result = await this.inner.getWorker(hubId, workerId);
    this.setCached(key, result);
    return result === null ? null : clone(result);
  }

  async putWorker(worker: WorkerProfile): Promise<void> {
    await this.inner.putWorker(worker);
    this.invalidateWorker(worker.hub_id, worker.worker_id);
  }

  async updateWorkerStatus(
    hubId: string,
    workerId: string,
    status: WorkerStatus,
    confirmedAt?: string,
  ): Promise<void> {
    await this.inner.updateWorkerStatus(hubId, workerId, status, confirmedAt);
    this.invalidateWorker(hubId, workerId);
  }

  private invalidateWorker(hubId: string, workerId: string): void {
    this.cache.delete(`workers:hub:${hubId}`);
    this.cache.delete(`worker:${hubId}:${workerId}`);
  }

  async getSlotLock(slotKey: string): Promise<SlotLock | null> {
    return this.inner.getSlotLock(slotKey);
  }

  async getSlotLockByBookingId(bookingId: string): Promise<SlotLock | null> {
    return this.inner.getSlotLockByBookingId(bookingId);
  }

  async listSlotLocksByWorker(workerId: string): Promise<SlotLock[]> {
    return this.inner.listSlotLocksByWorker(workerId);
  }

  async listSlotLocksByHub(hubId: string): Promise<SlotLock[]> {
    return this.inner.listSlotLocksByHub(hubId);
  }

  async listSlotLocksByMobile(mobile: string): Promise<SlotLock[]> {
    return this.inner.listSlotLocksByMobile(mobile);
  }

  async putSlotLockAtomic(
    lock: SlotLock,
    nowMs?: number,
  ): Promise<{ inserted: true } | { inserted: false }> {
    return this.inner.putSlotLockAtomic(lock, nowMs);
  }

  async updateSlotLockStatus(slotKey: string, holdStatus: HoldStatus): Promise<void> {
    return this.inner.updateSlotLockStatus(slotKey, holdStatus);
  }

  async updateSlotLock(
    slotKey: string,
    patch: Partial<Pick<SlotLock, "hold_status" | "cancelled_at" | "cancelled_reason">>,
  ): Promise<void> {
    return this.inner.updateSlotLock(slotKey, patch);
  }

  async appendAuditEvent(event: AuditEvent): Promise<void> {
    return this.inner.appendAuditEvent(event);
  }

  async listAuditEvents(limit?: number): Promise<AuditEvent[]> {
    return this.inner.listAuditEvents(limit);
  }
}
