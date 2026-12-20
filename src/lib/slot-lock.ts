import type { SlotLock } from "./schemas";

export function isSlotLockActive(
  lock: SlotLock | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!lock || lock.hold_status !== "simulated_hold_confirmed") return false;
  if (!lock.expires_at) return true;

  const expiresAt = Date.parse(lock.expires_at);
  if (!Number.isFinite(expiresAt)) return true;
  const referenceTime = Number.isFinite(nowMs) ? nowMs : Date.now();
  return expiresAt > referenceTime;
}
