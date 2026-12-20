import { readFileSync } from "fs";
import { buildDemoSeed } from "../src/lib/seed-data";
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
  const repo = createRepository(forceMemory ? "memory" : undefined);
  const mode = resolveBackendMode(forceMemory ? "memory" : undefined);

  const { hubs, workers, raceDemoTarget } = buildDemoSeed();

  for (const hub of hubs) {
    await repo.putHub(hub);
  }
  for (const worker of workers) {
    await repo.putWorker(worker);
  }

  console.log(`chowksetu-winter seed:demo`);
  console.log(`  backend_mode: ${mode}`);
  console.log(`  hubs_seeded: ${hubs.length}`);
  console.log(`  workers_seeded: ${workers.length}`);
  console.log(`  race_demo_target:`);
  console.log(`    worker_id: ${raceDemoTarget.worker_id}`);
  console.log(`    name: ${raceDemoTarget.name}`);
  console.log(`    hub_id: ${raceDemoTarget.hub_id}`);
  console.log(`    category: ${raceDemoTarget.category}`);
  console.log(`    appointment_fee_inr: ${raceDemoTarget.appointment_fee_inr}`);
  console.log(`    slot_hold_amount_inr: ${raceDemoTarget.slot_hold_amount_inr}`);
  console.log(`    available_dates: ${JSON.stringify(raceDemoTarget.available_dates)}`);
  console.log(`    available_slots: ${JSON.stringify(raceDemoTarget.available_slots)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
