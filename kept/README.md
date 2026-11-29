# Kept

Promises, kept before the conversation ends. Kept listens through Even G2 glasses and catches what you promise, what you're asked and what you offer. It prepares the real action from your Telegram, Gmail, Calendar, Drive and Notion, and sends only after you tap the lens, the R1 ring or a Telegram button. In the background it researches, drafts, briefs you before meetings and runs standing routines. The results land on the lens, in Telegram and as Google Docs in Drive `/Kept`.

Heads Up hackathon (Even Realities × TVM Ventures × Daos Hub): **AI Assistants & Work** + **Messaging & News**.

| Read | |
| --- | --- |
| Who uses it, when, and how the services fit | [use-cases.md](../docs/hackathon/use-cases.md) |
| Build spec | [kept-prd.md](../docs/hackathon/plans/kept-prd.md) |
| Strategy and pitch | [kept.md](../docs/hackathon/plans/kept.md) |
| Lens design system | [kept-ui.md](../docs/hackathon/design/kept-ui.md) |
| Long-running jobs (Grok-Bot research) | [long-running-agents.md](../docs/hackathon/research/long-running-agents.md) |
| Latest end-to-end run, with screenshots | [test/scenarios.md](../docs/hackathon/test/scenarios.md) |
| After the hackathon (incl. Slack) | [future.md](../docs/hackathon/plans/future.md) |

## Status (29 Nov 2026)

| Built and verified live | Next |
| --- | --- |
| Pairing, 30-day dashboard sign-in, live dashboard (connections, desk, jobs, routines) | Owed-to-me nudges (detected today, nudged later) |
| Speech: Deepgram live stream, Mark, push-to-talk | Notion writes (status updates behind a tap) |
| Detector: promises, requests, schedule requests, intros → cards with drafts | Hosting with HTTPS, then a real G2 + R1 pass |
| Approvals: lens or Telegram popup → 5 s undo → exactly-once send, restart-safe; a draft must read as a plain message to be sendable | Errand runner on a sandbox |
| **Telegram**: sends as you; a name resolves to exactly one chat, or no Send | Slack (write-up in future.md) |
| **Gmail**: a promise said "by email", or to someone with no Telegram chat, goes to their one address | |
| **Calendar**: free/busy, clash line, next free slot, hour strip, invite | |
| **Ask**: Telegram + Gmail + Calendar + Notion → a short answer with its source | |
| **@KeptBot chat**: text or voice notes route like Ask (answers, jobs, routines, tasks, inbox, brief, status) | |
| **Incoming Telegram**: new messages from chats you pick → a card with a drafted reply | |
| **Inbox**: "clear my inbox" → one card per unread email: reply in thread · archive · later | |
| **Notion tasks**: "add a task…" → a Projects row, behind the same tap | |
| **Edit by voice**: rewrites a draft; stale approvals are refused | |
| **Background jobs**: research / draft → Doc in Drive `/Kept`, card + Telegram; resume after restart, retries, questions, cancel | |
| **Voice routing**: question, task, routine, todo, inbox, brief, status, "how's that going?", "stop that" | |
| **Brief**: next meeting → Calendar + Crustdata + Telegram + Gmail + Notion → a two-column lens panel | |
| **Status**: Notion Projects database → counts, blockers, next due (no AI) | |
| **Routines**: a brief ~10 min before every meeting; spoken weekly/daily routines run as jobs | |
| **Kept's own computer**: a task that needs the web or a calculation borrows a CreateOS sandbox (`CREATEOS_API_KEY` + the `createos` CLI signed in), then deletes it | |

## Layout

```text
kept/
  shared/       protocol.ts (plugin ⇄ server messages), dotfont.ts (the 5×7 dot face)
  server/       Node 24 runs the TypeScript directly; dependencies: ws, telegram (GramJS)
    src/app.ts        HTTP + WebSocket routes, wiring
    src/session.ts    one connected lens: transcript (RAM, 120 s), detection, Ask, panels, edit
    src/desk.ts       cards + the approval state machine (pending → holding → executing → sent)
    src/executor.ts   the only module that sends: telegram.send, gmail.send, calendar.insert, notion.task
    src/agent.ts      one router for the lens and @KeptBot (questions, jobs, routines, tasks, inbox, panels)
    src/inbox.ts      incoming Telegram messages and Gmail triage → cards with drafted replies
    src/jobs.ts       durable background jobs: checkpoints, resume, retry, needs_input, cancel
    src/task.ts       the research / draft runner (plan → gather → write → save to Drive)
    src/routines.ts   standing instructions and the pre-meeting brief
    src/panels.ts     Brief and Status panels
    src/ask.ts        intent routing + answers with sources
    web/pair.html     the dashboard
  glasses/      Even Hub plugin (Vite + TypeScript, SDK 0.0.16)
    src/layouts.ts    every lens screen, built from shared tokens; checked by src/selfcheck.ts
```

## Run it

Requirements: Node 24+.

```sh
cp .env.example .env            # fill in what you have; every service is optional except DEBUG_TOKEN
cd server  && npm install && npm run dev      # http://localhost:8787
cd glasses && npm install && npm run dev      # http://localhost:5173
cd glasses && npm run simulate                # Even Hub simulator (automation API on :9898)
```

The lens shows a 6-digit code. Open <http://localhost:8787> and type it. That signs the dashboard in for 30 days and pairs the lens. From the dashboard, connect Google, link the Telegram bot and log in to your Telegram account.

**Notion:** on a hosted server (an https `KEPT_PUBLIC_URL`) with `NOTION_CLIENT_ID`/`NOTION_CLIENT_SECRET` set, people click **Connect Notion** on the dashboard; Notion's screen offers the *Kept starter* template (set as the connection's template URL in the developer portal) or a page picker. Running locally, create an **API token** connection at [app.notion.com/developers/connections](https://app.notion.com/developers/connections), put its token in `NOTION_TOKEN`, create a page called "Kept" and share it with the connection (••• → Connections). Then run `npm run notion:seed` in `server/`. It builds a Projects database and two notes pages for Status and Brief.

**Telegram chats on the lens:** on the dashboard, list the chats whose new messages should become cards (names, comma-separated). Nothing else is read.

**Demo data:** `npm run demo:seed -- --meeting-in=10` inserts three unread emails from the reserved `acme.example` domain (inserted, never sent) and adds an "Acme pilot" meeting with no invites. `--clean` removes them. For a recording, start the server with `KEPT_DEMO_PEER=me` (names not in your chats go to your Saved Messages, labelled "demo") and `KEPT_INBOX_QUERY="from:acme.example is:unread"` (the inbox shows only the demo mail). The video is recorded and rendered by [demo/](../demo/README.md).

**Packaged build:** `npm run pack` in `glasses/` builds `kept.ehpk`, with the network whitelist set to `VITE_KEPT_SERVER`. Real G2 hardware needs a server the phone can reach over HTTPS: set `VITE_KEPT_SERVER=https://your-host` before packing.

## Checks

```sh
cd server  && npm run check        # approvals, undo, restart reconciliation, jobs, routines, scheduler, routing, secrets, HTTP + WS
cd server  && npm run smoke        # live: Deepgram, AI, Calendar, Gmail, Drive, bot, Telegram account (+ --paid for Crustdata)
cd server  && npm run scenarios    # end to end through the simulator; writes docs/hackathon/test/scenarios.md
cd glasses && npm run check        # every layout through the SDK validator, overflow and the firmware font
```

`npm run scenarios` needs the server, Vite and the simulator running, and stops if no lens is connected. With no lens, every test card would reach Telegram as a real popup. Its test approvals go to a dev log, and cards that would message someone are dropped, not tapped.

## Privacy and safety

- Audio is never stored. The server keeps a 120-second transcript in memory only. Mark-only mode sends a few seconds only when you tap.
- Nothing goes to another person without your tap, and a 5 s undo follows every tap. The executor runs exactly the approved version, claims it atomically, and marks a send interrupted by a restart as *unknown* rather than retrying it.
- Text from messages and pages is wrapped as untrusted data in every prompt. Email headers are stripped of line breaks.
- Tokens are sealed with AES-256-GCM. Keys live only in `kept/.env`.

## Prior work and credits

Built during the hackathon (from 23 Nov 2026) except:

- The plugin scaffold follows Even Realities' official [evenhub-templates](https://github.com/even-realities/evenhub-templates) (MIT): event routing rules and project layout.
- Kept Drive's design ports ideas from Garden, an earlier project by the same author.
- Patterns (not code) from CopilotKit's OpenBot (MIT): a single gateway for actions, fail-closed approvals, the activity trail, asking for help, and routine limits. Also from OpenMausBot: the job runtime contract and the crash guard. See [archive/README.md](../archive/README.md).

License: MIT.
