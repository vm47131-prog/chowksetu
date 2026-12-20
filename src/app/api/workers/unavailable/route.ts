import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getServerRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import { findBackupWorkers, getNowIST } from "@/lib/booking-service";
import { buildCancellationWhatsAppDraft } from "@/lib/whatsapp-draft";
import { isSlotLockActive } from "@/lib/slot-lock";
import { checkRateLimit, getClientIp, rateLimitResponse, requireAdminKey } from "@/lib/security";

const UnavailableBodySchema = z.object({
  hub_id: z.string().min(1),
  worker_id: z.string().min(1),
  reason: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

export async function POST(req: Request) {
  try {
    const guard = requireAdminKey(req);
    if (guard) return guard;
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 15, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo } = await getServerRepo();
    const body = await req.json();
    const parsed = UnavailableBodySchema.parse(body);

    const now = getNowIST();
    const targetDate = parsed.date ?? now.date;

    const hubs = await repo.listHubs();
    const hubNameById = new Map(hubs.map((h) => [h.hub_id, h.display_name]));

    const worker = await repo.getWorker(parsed.hub_id, parsed.worker_id);
    if (!worker) {
      return NextResponse.json(
        { error: "worker_not_found", message: "Worker not found" },
        { status: 404 },
      );
    }

    // Add date to unavailable_dates (deduplicated)
    const unavailableDates = new Set(worker.unavailable_dates ?? []);
    unavailableDates.add(targetDate);
    const updatedWorker: typeof worker = {
      ...worker,
      unavailable_dates: Array.from(unavailableDates),
    };
    await repo.putWorker(updatedWorker);

    // Find affected bookings only for this specific date
    const lockNowMs = Date.parse(getNowIST().iso);
    const locks = await repo.listSlotLocksByWorker(parsed.worker_id);
    const affectedDateLocks = locks.filter(
      (l) => l.date === targetDate && isSlotLockActive(l, lockNowMs),
    );

    const enriched = await Promise.all(
      affectedDateLocks.map(async (lock) => {
        await repo.updateSlotLockStatus(lock.slot_key, "cancelled_by_worker");
        const backups = await findBackupWorkers(repo, {
          hub_id: parsed.hub_id,
          category: worker.category,
          date: lock.date,
          slot_time: lock.slot_time,
          exclude_worker_id: parsed.worker_id,
        });
        const whatsapp_draft = buildCancellationWhatsAppDraft({
          customerName: lock.customer_name,
          cancelledWorkerName: worker.name,
          hubDisplayName: hubNameById.get(lock.hub_id) ?? lock.hub_id,
          date: lock.date,
          slotTime: lock.slot_time,
          frozenAppointmentFeeInr: lock.appointment_fee_inr,
          frozenSlotHoldInr: lock.slot_hold_amount_inr,
          backupWorkers: backups.map((bw) => ({
            name: bw.worker.name,
            hub: bw.worker.hub_id,
            appointment_fee_inr: bw.worker.appointment_fee_inr,
            slot_hold_amount_inr: bw.worker.slot_hold_amount_inr,
            freshness: bw.freshness,
          })),
        });
        return {
          slot_key: lock.slot_key,
          booking_id: lock.booking_id,
          backup_workers: backups,
          slot_lock: { ...lock, hold_status: "cancelled_by_worker" },
          whatsapp_draft,
        };
      }),
    );

    return NextResponse.json({
      worker: updatedWorker,
      affected_bookings: enriched,
      unavailable_date: targetDate,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: err.issues },
        { status: 400 },
      );
    }
    const message = err instanceof Error ? err.message : "Unknown error";
    if (message.includes("worker_not_found")) {
      return NextResponse.json(
        { error: "worker_not_found", message },
        { status: 404 },
      );
    }
    return getServerRepoConfigError(err);
  }
}
