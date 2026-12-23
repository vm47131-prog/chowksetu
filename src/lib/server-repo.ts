import { NextResponse } from "next/server";
import {
  createMemoryRepository,
  DynamoDBRepository,
  resolveBackendMode,
  type BackendMode,
  type ChowkSetuRepository,
} from "./repo";
import { buildDemoSeed } from "./seed-data";
import { CachingRepository } from "./repo/caching-repo";

const GLOBAL_REPO_KEY = "__chowksetu_server_repo";
const GLOBAL_SEEDED_KEY = "__chowksetu_seeded";

export function getServerRepoConfigError(err: unknown): Response {
  const message = err instanceof Error ? err.message : "Backend not configured";
  return NextResponse.json(
    { error: "service_unavailable", message },
    { status: 503 },
  );
}

export async function getServerRepo(): Promise<{
  repo: ChowkSetuRepository;
  backend_mode: BackendMode;
}> {
  const mode = resolveBackendMode();

  const cached = (globalThis as any)[GLOBAL_REPO_KEY] as
    | { repo: ChowkSetuRepository; backend_mode: BackendMode }
    | undefined;

  if (cached && cached.backend_mode === mode) {
    return cached;
  }

  const repo =
    mode === "memory"
      ? createMemoryRepository()
      : new DynamoDBRepository();

  if (mode === "memory") {
    const alreadySeeded = Boolean((globalThis as any)[GLOBAL_SEEDED_KEY]);
    if (!alreadySeeded && (await repo.listHubs()).length === 0) {
      const { hubs, workers } = buildDemoSeed();
      for (const hub of hubs) await repo.putHub(hub);
      for (const worker of workers) await repo.putWorker(worker);
      (globalThis as any)[GLOBAL_SEEDED_KEY] = true;
    }
  }

  const result = {
    repo: new CachingRepository(repo),
    backend_mode: mode,
  };
  (globalThis as any)[GLOBAL_REPO_KEY] = result;
  return result;
}

export async function resetMemoryDemoRepo(): Promise<{
  backend_mode: "memory";
  hubs_count: number;
  workers_count: number;
}> {
  const mode = resolveBackendMode();
  if (mode !== "memory") {
    throw new Error("Demo reset API is restricted to memory mode");
  }

  const repo = createMemoryRepository({ loadFromFile: false });
  const { hubs, workers } = buildDemoSeed();
  for (const hub of hubs) await repo.putHub(hub);
  for (const worker of workers) await repo.putWorker(worker);

  (globalThis as any)[GLOBAL_REPO_KEY] = {
    repo: new CachingRepository(repo),
    backend_mode: "memory",
  };
  (globalThis as any)[GLOBAL_SEEDED_KEY] = true;

  return {
    backend_mode: "memory",
    hubs_count: hubs.length,
    workers_count: workers.length,
  };
}
