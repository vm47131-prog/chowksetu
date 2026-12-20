import { NextResponse } from "next/server";
import {
  getServerRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import { findBackupWorkers } from "@/lib/booking-service";
import { buildCancellationWhatsAppDraft } from "@/lib/whatsapp-draft";
import { getEnv } from "@/lib/env";
import { getFreshnessStatus } from "@/lib/freshness";
import { computeBookingBreakdown } from "@/lib/schemas";
import { requireAdminKey } from "@/lib/security";
import type { MarketHub, WorkerProfile, SlotLock } from "@/lib/repo/types";

export async function GET(req: Request) {
  try {
    const guard = requireAdminKey(req);
    if (guard) return guard;
    const { repo, backend_mode } = await getServerRepo();
    const hubs = (await repo.listHubs()).sort(
      (a: MarketHub, b: MarketHub) => a.display_name.localeCompare(b.display_name),
    );
    const workers = await repo.listAllWorkers();
    const hubNameById = new Map(hubs.map((h) => [h.hub_id, h.display_name]));

    const workersWithMeta = await Promise.all(
      workers.map(async (w: WorkerProfile) => {
        const freshness = getFreshnessStatus(
          w.last_confirmed_at,
          new Date(),
          getEnv().STALE_THRESHOLD_HOURS,
        );
        const breakdown = computeBookingBreakdown(
          w.appointment_fee_inr,
          w.slot_hold_amount_inr,
        );
        return { ...w, freshness, breakdown };
      }),
    );

    const allLocks: any[] = [];
    for (const w of workers) {
      const locks = await repo.listSlotLocksByWorker(w.worker_id);
      allLocks.push(...locks);
    }

    const dedupedLocks = Array.from(
      new Map(allLocks.map((l) => [l.slot_key, l])).values(),
    ).sort(
      (a: SlotLock, b: SlotLock) => (b.created_at ?? "").localeCompare(a.created_at ?? ""),
    );

    const cancelled_recovery = await Promise.all(
      dedupedLocks
        .filter((l) => l.hold_status === "cancelled_by_worker")
        .map(async (lock) => {
          const worker = await repo.getWorker(lock.hub_id, lock.worker_id);
          const backupWorkers = worker
            ? await findBackupWorkers(repo, {
                hub_id: lock.hub_id,
                category: worker.category,
                date: lock.date,
                slot_time: lock.slot_time,
                exclude_worker_id: lock.worker_id,
              })
            : [];
          const whatsapp_draft = buildCancellationWhatsAppDraft({
            customerName: lock.customer_name,
            cancelledWorkerName: worker?.name ?? lock.worker_id,
            hubDisplayName: hubNameById.get(lock.hub_id) ?? lock.hub_id,
            date: lock.date,
            slotTime: lock.slot_time,
            frozenAppointmentFeeInr: lock.appointment_fee_inr,
            frozenSlotHoldInr: lock.slot_hold_amount_inr,
            backupWorkers: backupWorkers.map((bw: any) => ({
              name: bw.worker.name,
              hub: bw.worker.hub_id,
              appointment_fee_inr: bw.worker.appointment_fee_inr,
              slot_hold_amount_inr: bw.worker.slot_hold_amount_inr,
              freshness: bw.freshness,
            })),
          });
          return {
            ...lock,
            backup_workers: backupWorkers,
            whatsapp_draft,
          };
        }),
    );

    const audit_events = await repo.listAuditEvents(100);

    return NextResponse.json({
      backend_mode,
      stale_threshold_hours: getEnv().STALE_THRESHOLD_HOURS,
      hubs,
      workers: workersWithMeta,
      bookings: dedupedLocks,
      cancelled_recovery,
      audit_events,
    });
  } catch (err) {
    return getServerRepoConfigError(err);
  }
}
