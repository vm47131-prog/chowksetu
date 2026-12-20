import { readFileSync } from "fs";
import { buildDemoSeed } from "../src/lib/seed-data";
import {
  bookWorkerSlot,
  findBackupWorkers,
} from "../src/lib/booking-service";
import { createRepository, resolveBackendMode } from "../src/lib/repo";

function loadEnvLocalIfPresent(): void {
  try {
    const text = readFileSync(new URL(".env.local", import.meta.url), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // no .env.local present; continue without it
  }
}

async function main(): Promise<void> {
  loadEnvLocalIfPresent();
  const args = process.argv.slice(2);
  const forceMemory = args.includes("--memory");

  const { hubs, workers, raceDemoTarget } = buildDemoSeed();

  const repo = createRepository(forceMemory ? "memory" : undefined);
  const mode = resolveBackendMode(forceMemory ? "memory" : undefined);

  if (!forceMemory) {
    console.warn(
      "race:demo: not running in --memory mode. Ensure DynamoDB is seeded with a fresh run suffix; existing locks will cause slot_conflict.",
    );
  }

  for (const hub of hubs) await repo.putHub(hub);
  for (const worker of workers) await repo.putWorker(worker);

  const target = raceDemoTarget;
  const date = target.available_dates[0];
  const slot_time = target.available_slots[0];

  const requests = Array.from({ length: 10 }, (_, i) => {
    const start = process.hrtime.bigint();
    return bookWorkerSlot(repo, {
      hub_id: target.hub_id,
      worker_id: target.worker_id,
      date,
      slot_time,
      customer_name: `Race Customer ${i + 1}`,
      mobile: `+91-90000-${String(100 + i).padStart(4, "0")}`,
      idempotency_key: `race-${date}-${slot_time}-${i + 1}`,
    }).then((result) => {
      const end = process.hrtime.bigint();
      const elapsedMs = Number(end - start) / 1_000_000;
      return { result, elapsedMs, index: i + 1 };
    });
  });

  const outcomes = await Promise.all(requests);

  const confirmed = outcomes.filter((o) => o.result.status === "confirmed");
  const conflicts = outcomes.filter((o) => o.result.status === "slot_conflict");
  const idempotent = outcomes.filter((o) => o.result.status === "idempotent_replay");

  console.log(`chowksetu-winter race:demo`);
  console.log(`  backend_mode: ${mode}`);
  console.log(`  target: ${target.name} (${target.worker_id}) @ ${target.hub_id}`);
  console.log(`  slot: ${date} ${slot_time}`);
  console.log(`  total_requests: ${outcomes.length}`);
  console.log(`  confirmed: ${confirmed.length}`);
  console.log(`  slot_conflict: ${conflicts.length}`);
  console.log(`  idempotent_replay: ${idempotent.length}`);

  for (const o of outcomes) {
    if (o.result.status === "confirmed") {
      console.log(`  [#${o.index}] ${o.elapsedMs.toFixed(1)}ms WINNER booking_id=${o.result.booking.booking_id}`);
    } else if (o.result.status === "idempotent_replay") {
      console.log(`  [#${o.index}] ${o.elapsedMs.toFixed(1)}ms idempotent_replay booking_id=${o.result.booking.booking_id}`);
    } else {
      const backupName =
        o.result.backup_workers[0]?.worker.name ?? "(none)";
      console.log(
        `  [#${o.index}] ${o.elapsedMs.toFixed(1)}ms slot_conflict backups>=${o.result.backup_workers.length} first=${backupName}`,
      );
    }
  }

  let ok = true;
  if (confirmed.length !== 1) {
    console.error(`  INVARIANT FAIL: expected exactly 1 confirmed, got ${confirmed.length}`);
    ok = false;
  }
  if (conflicts.length !== 9) {
    console.error(`  INVARIANT FAIL: expected exactly 9 slot_conflict, got ${conflicts.length}`);
    ok = false;
  }
  for (const o of conflicts) {
    if ((o.result.backup_workers ?? []).length < 1) {
      console.error(`  INVARIANT FAIL: conflict #${o.index} has no backup workers`);
      ok = false;
    }
  }
  if (idempotent.length !== 0) {
    console.error(`  INVARIANT FAIL: expected 0 idempotent_replay, got ${idempotent.length}`);
    ok = false;
  }

  if (!ok) {
    console.error("race:demo INVARIANT FAILED");
    process.exit(1);
  }

  console.log("race:demo 10-way race invariant PASSED (1 confirmed, 9 slot_conflict, every conflict has backup)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
