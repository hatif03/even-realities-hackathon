# Final day plan: a reliable Kept for PMs and executives

Written 29 Nov 2026, 02:00 IST. **Submission deadline: Mon 30 Nov 01:29 IST (29 Nov 23:59 Dubai).** About 23 working hours.

## Where we are (verified live today)

`npm run smoke` passes 8/8:
- Deepgram
- the AI model (IFM)
- Google Calendar
- Gmail
- Google Drive
- the Telegram bot (linked)
- your Telegram account (@haatiff)
- Crustdata

These features work end to end on the simulator:
- Pairing, the dashboard, and live speech.
- Promise detection, then a card, then an approval on the lens or in Telegram, then a 5 s undo, then a real Telegram send as you.
- Scheduler: free/busy, the strip, the Say line, and a Calendar invite or hold.
- Ask: your own Telegram, Gmail and Calendar, answered with a source.
- Edit by voice.

The repo is public (`hatif03/even-realities-hackathon`), and no keys are in its history.

## Who it's for

**Product managers and executives:** back-to-back meetings, decisions scattered across Slack, Notion, email and Telegram, and follow-ups that slip. Kept stays "promises, kept before the conversation ends". It becomes a chief of staff around that core.

| PM moment | Kept feature | Sources |
| --- | --- | --- |
| Walking into a meeting | **Brief**: who, their company, where we left it, what's open both ways, on one dense screen | Calendar, Gmail, Slack, Telegram, Notion, Crustdata |
| In the meeting | **Promise / Scheduler / Edit by voice** (built) | Telegram, Gmail, Calendar |
| "Where's the launch at?" | **Status**: a Notion project database, rolled up by status, with blockers and owners | Notion |
| Back from a meeting block | **Catch-up**: a Slack channel or Telegram group in 3 lines, plus "2 waiting on you" | Slack, Telegram |
| "Draft the PRD outline" / "Research Acme" | **Background job**: it runs while you keep talking; the result is a Google Doc in Kept Drive, and a card arrives when it's done | AI, Drive, Crustdata |
| Any question | **Ask** (built), extended to Slack and Notion | All |

## What we build, in order

### 1. Background job engine (reliability first)

- **Storage:** a `jobs` table in SQLite with `queued`, `running`, `done` and `failed` states.
- **Claiming:** a worker claims a job with a lease; two run at once.
- **Limits:** each job has a timeout and up to 3 retries with backoff.
- **Restarts:** after a restart, jobs whose lease expired go back to the queue. Nothing is lost and nothing runs twice. This copies OpenMausBot's queue and crash-guard rules and Garden's journal idea.
- **Results:** a finished job puts a Desk card on the lens, or sends a @KeptBot message if the glasses are off.
- **Used by:** Brief, Research, Draft doc, Catch-up, and Ask questions that take more than about 8 s.

### 2. Kept Drive (the Garden mount, scoped to what's safe in a day)

- **The `/Kept` folder in your Drive:** `briefs/`, `research/`, `meetings/` and a `Kept Ledger` Sheet (every promise and send).
- **Writes never overwrite:** Kept creates documents and appends rows only, so the human and the agent can never collide. That is Garden's conflict rule taken to its safest form.
- **Reads** go through bounded exports (at most 8 KB of text per document), using Garden's bounded-read idea.
- **Gmail send adapter**, so email promises send for real.

### 3. Connectors: Slack, Notion, Crustdata

- **Slack**, through the official Web API with a user token:
  - Read: channel history, threads and search.
  - Write: `chat.postMessage`, only through an approval.
  - The command shapes follow the agent-slack reference (MIT).
- **Notion**, through the official API with an integration token:
  - Read: search, page text, and database queries.
  - Write: create a page or append to one, only through an approval.
  - The approach follows vibe-notionbot (MIT).
- **Crustdata:** company enrichment from the attendee's email domain: size, funding, HQ, one line. Cached per domain to save credits.

### 4. A dense lens for details

The design rules stay the same: one firmware font, brightness tiers, at most 8 text containers. Density comes from **two columns of one-line facts** plus scroll-to-page.

- **Brief:**
  - Left column: event, time, people, company line.
  - Right column: I owe, they owe, the last thread line, the Notion page status.
  - Page 2: the last 3 messages.
- **Status:** counts by status (e.g. `12 done · 5 doing · 2 blocked`), then the blocked items with their owners.
- **Catch-up:** 3 summary lines, the number waiting on you, and a Reply action.
- **Answer:** gains `More` for long answers.

### 5. The dashboard

- **An Integrations panel:** each service shows its live status (from the self-test), with Connect / Disconnect.
- **Slack and Notion tokens are pasted in the dashboard,** stored encrypted, and never kept in `.env`.
- **A "Run self-test" button.**
- **A Jobs list:** running, done, and failed with the reason.

### 6. Prove it works

- `npm run check` (unit and layout checks)
- `npm run smoke` (live integrations)
- A new `npm run e2e` that drives the simulator through every scenario: pair, promise and send, schedule, ask, brief, a background job, and catch-up. It saves screenshots for the README and the video.

## Timeline (IST)

| When | What | Done means |
| --- | --- | --- |
| Sun 02:00–08:00 | Job engine · Kept Drive · Gmail send · Integrations panel | A research job survives a server restart and lands as a Doc in `/Kept/research` |
| 08:00–14:00 | Slack · Notion · Crustdata · Brief screen · Catch-up | A brief before a calendar event shows company and open items; Slack catch-up works |
| 14:00–19:00 | Status screen · Ask over Slack/Notion · `npm run e2e` · fixes | The e2e run passes every scenario twice in a row |
| **19:00 freeze** | README, screenshots, description, the 5 API feature requests | No new features after this |
| 19:00–22:00 | Record the ≤3:00 video (I drive the simulator; you narrate) | Video exported |
| **22:00–23:00** | Push, then submit on DoraHacks (both tracks) | Submitted with a 2.5 h buffer |
| 30 Nov–3 Dec | Host on CreateOS (HTTPS, for real G2), test on hardware, errand runner, Demo Day pitch | Live demo on G2 + R1 |

**Cut lines:**
- If Slack or Notion tokens haven't arrived by 12:00, that connector moves to the pitch.
- The errand runner and the CreateOS hosting move to after submission. Submission accepts a simulator video.

## Needed from you

1. **Slack user token** (steps in the chat reply).
2. **Notion integration secret,** plus sharing one "Projects" database and a few pages with it.
3. **Demo content:** a Slack channel with a few realistic messages, and a Notion Projects database (Name, Status, Owner).
4. **OK to push** each commit to the public repo as I go.
5. **Re-consent Google on the morning of 3 Dec.** Testing-mode tokens expire 7 days after consent (2 Dec at 20:08).
