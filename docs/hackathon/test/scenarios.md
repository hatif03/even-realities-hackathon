# Kept: end-to-end scenario run

Run 2026-11-28 21:27 UTC against the live stack: the Kept server, the Even Hub simulator (real taps through its automation API) and the real services (Deepgram is bypassed: speech is injected as text). **17/17 passed.** Re-run with `npm run scenarios` in `kept/server`.

| # | Scenario | Result | Time | What the lens showed |
| --- | --- | --- | --- | --- |
| 1 | Pair and connect | pass | 0.7 s | lens on ambient |
| 2 | Approve a send: card → Send → 5 s undo → SENT, exactly once | pass | 8.3 s | card done, approval sent |
| 3 | Undo inside the 5 s window, then Drop | pass | 4.9 s | nothing sent; card dropped |
| 4 | Speech → promise detected → card (then dropped) | pass | 3.6 s | promise: "Send pilot plan and one-pager" (YOU SAID · 2026-12-04) |
| 5 | Scheduling request → calendar check → schedule card (then dropped) | pass | 5.6 s | "Mon 15:00 is free" ·  |
| 6 | Ask a question → answer with its source | pass | 8.6 s | "Your calendar is clear for the next two weeks." · Calendar · next 14 days |
| 7 | Edit a draft by voice | pass | 2.1 s | now: "Hi Sam, as discussed in our meeting earlier today I am attaching the deck for your review." "Hi Sam, attaching the deck as discussed. I'll call Thursday." |
| 8 | Ask for work → background job starts → keep going | pass | 4.3 s | JOB · Notion Business Model |
| 9 | "How is that going?" → live job status | pass | 1.7 s | "Notion Business Model: Planning" |
| 10 | Job finishes → DONE card + Doc in Drive /Kept | pass | 39.7 s | 4 steps · doc saved · "Notion earns via SaaS subscriptions, likely" |
| 11 | "Stop that" → background job cancelled | pass | 1.7 s | "Stopped: Memo: note apps." |
| 12 | "Brief me on my next meeting" → brief panel | pass | 2.1 s | BRIEF · nothing in the next 24 h / No meetings ahead / Say "brief me on…" / with a name for / a person brief / Calendar |
| 13 | "How are my projects doing?" → status panel | pass | 3.0 s | STATUS · no Projects database / Nothing shared yet / Share a Projects / database with the / Kept integration / Notion |
| 14 | Routine by voice: "every Friday at 4 pm, draft my weekly update" | pass | 2.1 s | "Fri at 4 pm: Weekly update. Each run lands as a card and a Doc. Turn it off on the dashboard." · stored as Fri 16:00 |
| 15 | Brief arrives ~10 min before a meeting → Show brief → panel | pass | 7.0 s | card "BRIEF · 03:06 Kept test · pilot review · In 9 min" → NEXT · 03:06 Kept test · pilot review · in 9 min |
| 16 | Ambient: Quiet while people talk | pass | 0.8 s | mode ears, 0 waiting, 0 jobs |
| 17 | Ambient: Glance once the room goes quiet | pass | 20.1 s | no event soon |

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
