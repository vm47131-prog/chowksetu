import { NextResponse } from "next/server";
import { getServerRepo, getServerRepoConfigError } from "@/lib/server-repo";
import { getEnv } from "@/lib/env";
import { buildDemoSeed } from "@/lib/seed-data";
import type { MarketHub } from "@/lib/repo/types";

export async function GET(_req: Request) {
  try {
    const { repo, backend_mode } = await getServerRepo();
    const hubs = (await repo.listHubs()).sort(
      (a: MarketHub, b: MarketHub) => a.display_name.localeCompare(b.display_name),
    );

    let raceDemoTarget:
      | { hub_id: string; worker_id: string; date: string; slot_time: string }
      | null = null;
    if (backend_mode === "memory") {
      const target = buildDemoSeed().raceDemoTarget;
      const worker = await repo.getWorker(target.hub_id, target.worker_id);
      if (worker) {
        raceDemoTarget = {
          hub_id: target.hub_id,
          worker_id: target.worker_id,
          date: worker.available_dates[0],
          slot_time: worker.available_slots[0],
        };
      }
    }

    return NextResponse.json({
      backend_mode,
      hubs,
      stale_threshold_hours: getEnv().STALE_THRESHOLD_HOURS,
      race_demo_target: raceDemoTarget,
    });
  } catch (err) {
    return getServerRepoConfigError(err);
  }
}
