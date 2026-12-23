import { NextResponse } from "next/server";
import { getServerRepo, getServerRepoConfigError } from "@/lib/server-repo";
import { getEnv } from "@/lib/env";
import { buildDemoSeed } from "@/lib/seed-data";
import { normalizeHubId } from "@/lib/hub-normalizer";
import { resolveHubGeo } from "@/lib/schemas";
import type { MarketHub } from "@/lib/repo/types";

function matchesHubQuery(hub: MarketHub, query: string): boolean {
  const lowerQuery = query.trim().toLowerCase();
  const normalizedQuery = normalizeHubId(query);
  const fields = [
    hub.display_name,
    hub.city_area,
    hub.district_name ?? "",
    hub.state_name ?? "",
    ...(hub.aliases ?? []),
  ];

  if (fields.some((field) => field.toLowerCase().includes(lowerQuery))) {
    return true;
  }
  if (!normalizedQuery) return false;

  return [hub.hub_id, hub.display_name, hub.city_area, ...(hub.aliases ?? [])].some(
    (field) => normalizeHubId(field).includes(normalizedQuery),
  );
}

export async function GET(req: Request) {
  try {
    const { repo, backend_mode } = await getServerRepo();
    const { searchParams } = new URL(req.url);
    const state = searchParams.get("state")?.trim().toLowerCase() || undefined;
    const district = searchParams.get("district")?.trim().toLowerCase() || undefined;
    const q = searchParams.get("q")?.trim() || undefined;

    const hubs = (await repo.listHubs())
      .filter((hub: MarketHub) => {
        const geo = resolveHubGeo(hub);
        if (
          state &&
          geo.state_code.toLowerCase() !== state &&
          geo.state_name.toLowerCase() !== state
        ) {
          return false;
        }
        if (
          district &&
          geo.district_id.toLowerCase() !== district &&
          geo.district_name.toLowerCase() !== district
        ) {
          return false;
        }
        if (q && !matchesHubQuery(hub, q)) return false;
        return true;
      })
      .sort((a: MarketHub, b: MarketHub) =>
        a.display_name.localeCompare(b.display_name),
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
