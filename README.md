# ChowkSetu

## AI Booking Agent for Daily-Wage Workers & Local Hubs in Bihar

Connecting households and contractors with local workers across Patna hubs, including Kankarbagh and Boring Road.

## The Real-World Problem (Two Perspectives)

### For Workers (Majdoors & Construction Workers)

At traditional Labour Chowks, workers often gather early - around 7 AM in summer - with no certainty of finding work that day, unpredictable income, and little visibility into upcoming jobs. In Bihar's harsh winter cold and dense fog, arriving late can mean customers have already hired others, leaving workers with fewer jobs and lower wages.

### For Customers & Contractors

Finding a reliable mason, plumber, electrician, carpenter, painter, or helper is often manual and frustrating. A household with an urgent submersible pump failure may have to visit local markets or call contacts one by one, with little ability to verify skills or experience. Festive seasons and emergencies can make shortages worse.

### The Core Gap

Dependence on physical presence keeps workers seeking jobs disconnected from customers who need skilled help.

## How ChowkSetu Solves It

- WhatsApp-style conversational UI in Hinglish, Hindi, and English.
- Search workers by hub, skill, date, and slot, with transparent visit fees and hold/balance breakdowns.
- Two-step booking confirmation: show a preview, then wait for an explicit Yes / No response.
- Atomic slot locking prevents double bookings. The memory repository uses `SLK#` for slot locks and `BKG#` for archived booking history.
- Session-authenticated mobile auto-fill and an ownership-mismatch guard that displays only a masked number, such as `98****3210`.
- Self-service booking lookup, cancellation, and rescheduling, with clear `Status:` labels and booking date/slot times shown as IST wall-clock values.

## Core Capabilities

### 3-Tier Geo Filtering (State → District → Hub)

Hub resolution is scoped State (`BR`) → District (`patna`) → Hub. Devanagari/Hindi aliases are expanded to Latin slugs (e.g., `कंकरबाग` → `kankarbagh`, `फुलवारी` → `phulwari`), and duplicate-hub/suggestion checks are district-scoped (`findSimilarHubs` filters candidates to the resolved district), so `BR → Patna → Hubs` maps consistently in every tool.

### Mode-Gated Conversational Worker Tools

Worker mode binds `propose_worker_registration`, `confirm_worker_registration`, and `set_worker_availability` (customer mode binds the booking tools instead). These tools:
- mask PII (contacts are only ever shown as `98****3210`-style masks),
- enforce session-mobile ownership checks (a different mobile returns `ownership_mismatch`),
- coerce numeric input (`appointment_fee_inr: "300"` → `300`; bare numeric `contact: 9876543210` → `"9876543210"`),
- require explicit Yes/No confirmation for previews and mutations.

### Voice-First Support (Multilingual STT/TTS)

Voice input uses the swappable `SttProvider` adapter in `src/lib/voice/`, defaulting to the free Web Speech API and ready for paid providers via `NEXT_PUBLIC_STT_PROVIDER`. The active UI locale maps to speech recognition languages such as `hi-IN` and `en-IN`; Worker Mode includes an Auto-Speak toggle, and spoken Hinglish numbers are normalized to integers before worker registration.

## Tech Stack & AWS Usage

- Next.js, TypeScript, and Tailwind CSS.
- Tool-calling AI agent with a 45-second server timeout and a 50-second client timeout; both timers are cleaned up.
- Repository abstraction supports Amazon DynamoDB and an in-memory repository for local testing and demos. DynamoDB writes lock records with `record_type=lock` and an atomic `attribute_not_exists(slot_key)` condition. The `SLK#` / `BKG#` key prefixes describe the memory repository's current-lock and archived-history records; DynamoDB uses its configured hubs, workers, and slots tables.

## Quick Start (Local Setup)

1. Install dependencies:

   ```sh
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill in the required values. For local demos, set `CHOWKSETU_BACKEND=memory` and provide a `GEMINI_API_KEY` for live agent responses. AWS credentials are only needed when using DynamoDB. Keep real secrets in `.env.local`; do not commit them.

   PowerShell:

   ```powershell
   Copy-Item .env.example .env.local
   ```

3. Start the development server:

   ```sh
   npm run dev
   ```

## Verification

Run these checks from this directory:

```sh
npm run typecheck
npm test
npm run build
```

Latest test run: **190/190 passing across 18 test files**.

## Project Structure

- `src/agent/` - System instructions, agent turn orchestration, and booking/search tools.
- `src/components/chat/` - WhatsApp-style chat UI, booking cards, and voice/chat interactions.
- `src/lib/repo/` - Repository interface and memory/DynamoDB adapters.
- `tests/` - Unit and integration tests for booking, auth, APIs, persistence, and agent tools.

## Future AGI Hacks — Observability, Resilience & Evals

**Track:** Track 06 — Open Innovation  
**Stack:** Next.js, TypeScript, Strands Agent SDK, DynamoDB, TraceAI (`@traceai/fi-core`), Multi-Provider LLM Router (`Groq → Gemini → OpenRouter`)

### How ChowkSetu Avoids Hallucinating

- Tool-grounded answers only (worker availability, fees, slots, hub details fetched live from DynamoDB tools: `search_workers_by_hub`, `get_worker_details`, `propose_booking_hold`).
- Explicit ambiguity & stale-data handling (warns when records are >24h old and asks to disambiguate duplicate worker names like Raju Electrician).
- Booking & PII guardrails (`sanitizeString()` masks raw 10-digit Indian mobile numbers to `90****0002` in final replies and TraceAI spans; critical queries bypass cache).
- TraceAI `chat.turn` span attributes: `agent.mode`, `geo.state`, `geo.district`, `geo.hub_id` (plus `chat.ui_language`, `chat.history_length`, `chat.message_length`, `chat.session_authenticated`).
- Multi-provider fallback (`Groq → Gemini → OpenRouter`) with 12s per-provider timeout and 42s total turn budget.

### Live Eval Progress (20-case Hinglish / Hindi / Bhojpuri suite)

| Phase | Live Eval | Unit Tests | Verified Changes |
| --- | ---: | ---: | --- |
| Baseline (Before) | 20/20 deterministic | 190/190 unit tests | Raw PII echo (`9000000002`), `get_worker_details` `not_found`, script mixing, 429 burst timeouts |
| Pass 1 (Pacing + Rules) | 20/20 deterministic | 190/190 unit tests | Added `--delay-ms=2000` pacing, script-mirroring rules, initial reply sanitization |
| Pass 2 (Root-Cause Fixes) | 20/20 deterministic | 190/190 unit tests | Resolved hub aliases (`kankarbagh`, `bailey_road`) via `resolveHubQuery`, verified `90****0002` masking, enforced literal `/worker` route |

Remaining live variances (Pass 2):
- One stray Devanagari word (`बजे`) in `discovery_hinglish_labour_danapur`.
- One transient provider 429/degraded reply in `emergency_hindi_gas_leak`.

### Reproduce

```sh
npm run eval:hinglish
npm run eval:hinglish -- --live --delay-ms=2000
```

- `npm run eval:hinglish` — 20/20 deterministic + 5/5 faithfulness self-tests.
- `npm run eval:hinglish -- --live --delay-ms=2000` — paced live evaluation with 2s between cases.

### TraceAI Screenshots

Placeholder screenshots:

- `docs/screenshots/trace-error-before.png`
- `docs/screenshots/trace-ok-after.png`
- `docs/screenshots/eval-18-20.png`
