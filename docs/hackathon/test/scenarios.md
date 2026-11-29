# Kept: end-to-end scenario run

Run 2026-11-29 08:24 UTC against the live stack: the Kept server, the Even Hub simulator (real taps through its automation API) and the real services (Deepgram is bypassed: speech is injected as text). **22/22 passed.** Re-run with `npm run scenarios` in `kept/server`.

| # | Scenario | Result | Time | What the lens showed |
| --- | --- | --- | --- | --- |
| 1 | Pair and connect | pass | 0.8 s | lens on ambient |
| 2 | Approve a send: card → Send → 5 s undo → SENT, exactly once | pass | 8.0 s | card done, approval sent |
| 3 | Undo inside the 5 s window, then Drop | pass | 4.8 s | nothing sent; card dropped |
| 4 | Speech → promise detected → card (then dropped) | pass | 5.3 s | promise: "Send pilot plan and one-pager" (YOU SAID) |
| 5 | Scheduling request → calendar check → schedule card (then dropped) | pass | 6.8 s | "Mon 15:00 is free" ·  |
| 6 | Ask a question → answer with its source | pass | 4.7 s | "Sun 29 Nov, 14:35 — Acme pilot with Sam Okafor." · Acme pilot · Sam Okafor · Calendar · 29 Nov |
| 7 | Edit a draft by voice | pass | 17.8 s | now: "Hi Sam, as discussed in our meeting earlier today I am attaching the deck for your review." "Hi Sam, I'm attaching the deck for your review. I'll call you on Thursday." |
| 8 | Ask from your own notes → answer cites the Notion page | pass | 3.7 s | "Needs the DPA template from Acme." · Recording consent review · Notion · 29 Nov |
| 9 | Incoming Telegram message → card with a drafted reply | pass | 5.3 s | TELEGRAM · Priya · Reply → Saved Messages "I'll get that to you." |
| 10 | "Clear my inbox" → one card per email → Archive | pass | 14.7 s | 3 unread emails need you. One card each: reply, archive or later. · archived "Data room is open" · next: INBOX · Priya Shah |
| 11 | "Add a task" → Notion row after one tap | pass | 11.6 s | "Send Dana the DPA template" → Notion row created (then archived) |
| 12 | Chat with @KeptBot (glasses off): a question about your projects | pass | 3.5 s | "Sam owns it, and it is blocked." · Ring gesture QA on G2 · Notion · 29 Nov |
| 13 | Ask for work → background job starts → keep going | pass | 5.0 s | JOB · Notion business model brief |
| 14 | "How is that going?" → live job status | pass | 2.4 s | "Notion business model brief: Planning" |
| 15 | Job finishes → DONE card + Doc in Drive /Kept | pass | 60.7 s | 4 steps · doc saved · "Freemium workspace monetized via paid subscriptions." |
| 16 | "Stop that" → background job cancelled | pass | 2.1 s | "Stopped: Memo: note apps." |
| 17 | "Brief me on my next meeting" → brief panel | pass | 12.7 s | NEXT · 14:35 Acme pilot · Sam Okafor · in 42 min / Sam Okafor, Acme / Raising $4M seed / Data room open; pilot pending consent / You owe: Send one-pager, pilot plan, intro Priya / They owe: Data room walkthrough Thursday / Last: Data room open; walk-through Thursday / Notes: Acme pilot — meeting notes / Calendar · Gmail · Notion |
| 18 | "How are my projects doing?" → status panel | pass | 4.0 s | STATUS · Projects · 7 items / 2 BLOCKED / 2 IN PROGRESS / 1 NOT STARTED / 2 DONE / ! Sam: Ring gesture QA on G2 / ! Dana: Recording consent review / Due Mon · You: / Investor update — November / Notion · Projects · 13:54 |
| 19 | Routine by voice: "every Friday at 4 pm, draft my weekly update" | pass | 1.7 s | "Fri at 4 pm: Weekly update draft. Each run lands as a card and a Doc. Turn it off on the dashboard." · stored as Fri 16:00 |
| 20 | Brief arrives ~10 min before a meeting → Show brief → panel | pass | 7.5 s | card "BRIEF · 14:03 Kept test · pilot review · In 9 min" → NEXT · 14:03 Kept test · pilot review · in 9 min |
| 21 | Ambient: Quiet while people talk | pass | 0.8 s | mode ears, 0 waiting, 0 jobs |
| 22 | Ambient: Glance once the room goes quiet | pass | 20.1 s | no event soon |

## Screens

**Pair and connect**: `01-home`

![01-home](scenarios/01-home.png)

**Approve a send: card → Send → 5 s undo → SENT, exactly once**: `02-card`

![02-card](scenarios/02-card.png)

**Approve a send: card → Send → 5 s undo → SENT, exactly once**: `03-undo`

![03-undo](scenarios/03-undo.png)

**Approve a send: card → Send → 5 s undo → SENT, exactly once**: `04-sent`

![04-sent](scenarios/04-sent.png)

**Speech → promise detected → card (then dropped)**: `05-detected`

![05-detected](scenarios/05-detected.png)

**Scheduling request → calendar check → schedule card (then dropped)**: `06-schedule`

![06-schedule](scenarios/06-schedule.png)

**Ask a question → answer with its source**: `07-answer`

![07-answer](scenarios/07-answer.png)

**Edit a draft by voice**: `08-edited`

![08-edited](scenarios/08-edited.png)

**Ask from your own notes → answer cites the Notion page**: `07b-notion-answer`

![07b-notion-answer](scenarios/07b-notion-answer.png)

**Incoming Telegram message → card with a drafted reply**: `08b-telegram-reply`

![08b-telegram-reply](scenarios/08b-telegram-reply.png)

**"Clear my inbox" → one card per email → Archive**: `08c-inbox-answer`

![08c-inbox-answer](scenarios/08c-inbox-answer.png)

**"Clear my inbox" → one card per email → Archive**: `08d-inbox-card`

![08d-inbox-card](scenarios/08d-inbox-card.png)

**"Clear my inbox" → one card per email → Archive**: `08e-inbox-next`

![08e-inbox-next](scenarios/08e-inbox-next.png)

**"Add a task" → Notion row after one tap**: `08f-task-card`

![08f-task-card](scenarios/08f-task-card.png)

**Ask for work → background job starts → keep going**: `09-job-started`

![09-job-started](scenarios/09-job-started.png)

**"How is that going?" → live job status**: `10-job-status`

![10-job-status](scenarios/10-job-status.png)

**Job finishes → DONE card + Doc in Drive /Kept**: `11-job-done`

![11-job-done](scenarios/11-job-done.png)

**"Stop that" → background job cancelled**: `12-job-stopped`

![12-job-stopped](scenarios/12-job-stopped.png)

**"Brief me on my next meeting" → brief panel**: `13-brief`

![13-brief](scenarios/13-brief.png)

**"How are my projects doing?" → status panel**: `14-status`

![14-status](scenarios/14-status.png)

**Routine by voice: "every Friday at 4 pm, draft my weekly update"**: `15-routine`

![15-routine](scenarios/15-routine.png)

**Brief arrives ~10 min before a meeting → Show brief → panel**: `16-brief-card`

![16-brief-card](scenarios/16-brief-card.png)

**Brief arrives ~10 min before a meeting → Show brief → panel**: `17-brief-panel`

![17-brief-panel](scenarios/17-brief-panel.png)

**Ambient: Quiet while people talk**: `18-quiet`

![18-quiet](scenarios/18-quiet.png)

**Ambient: Glance once the room goes quiet**: `19-glance`

![19-glance](scenarios/19-glance.png)
