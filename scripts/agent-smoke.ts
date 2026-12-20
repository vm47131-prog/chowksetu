import { readFileSync } from "fs";
import { buildDemoSeed } from "../src/lib/seed-data";
import { createMemoryRepository } from "../src/lib/repo/memory-repo";
import { runAgentTurn } from "../src/agent";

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

  if (!process.env.GEMINI_API_KEY) {
    console.log("Skipping live agent smoke test: GEMINI_API_KEY is not set");
    process.exit(0);
  }

  const repo = createMemoryRepository();
  const { hubs, workers } = buildDemoSeed("2026-12-17");
  for (const hub of hubs) await repo.putHub(hub);
  for (const worker of workers) await repo.putWorker(worker);

  const result = await runAgentTurn({
    repo,
    message: "Kankarbagh Main Market mein shaadi lights ke liye electrician chahiye",
    now: new Date("2026-12-17T10:00:00+05:30"),
  });

  console.log("=== Agent Smoke Test ===");
  console.log("Reply:", result.reply);
  console.log("Tool trace count:", result.tool_trace.length);
  console.log("UI cards count:", result.ui_cards.length);
  for (const card of result.ui_cards) {
    console.log("  Card type:", card.type);
  }
  for (const trace of result.tool_trace) {
    console.log("  Trace:", trace.tool, "->", trace.status, "-", trace.summary);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
