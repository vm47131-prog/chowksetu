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

Latest test run: **117/117 passing across 9 test files**.

## Project Structure

- `src/agent/` - System instructions, agent turn orchestration, and booking/search tools.
- `src/components/chat/` - WhatsApp-style chat UI, booking cards, and voice/chat interactions.
- `src/lib/repo/` - Repository interface and memory/DynamoDB adapters.
- `tests/` - Unit and integration tests for booking, auth, APIs, persistence, and agent tools.
