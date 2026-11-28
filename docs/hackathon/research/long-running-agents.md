# Long-running agents on G2: what Grok Bot does, why G2 can't do it the same way, and Kept's design

Research date: 29 Nov 2026. Sources are at the end.

## 1. What "Grok Bot" is

Grok Bot is xAI's persistent agent product, in beta since August 2026. The reported shape:

- **Always on:** each Bot runs on its own cloud computer and keeps working after you close the laptop.
- **A chief of staff and specialists:** one coordinating Bot hands lanes (inbox, expenses, bug fixes) to specialist Bots.
- **Routines learned once:** you show a Bot a task, and it reruns it as a routine, taking corrections.
- **Voice:** you assign and manage long-running tasks by speech, while the Bot keeps working.
- **Budgets:** a weekly usage allowance per tier, with overage billed at token cost.

OpenMausBot (in this repo, Apache-2.0) is an open-source Grok Bot alternative. Its design notes are the closest thing to an engineering spec for this category. Three of them matter for Kept:

1. **One job record and one lifecycle** (`docs/runtime-contract.md`):
   - States: `queued → running → completed | failed | cancelled`, plus `waiting` (handed work out), `needs_input` (a question for the person) and `continue` (stopped at a step cap, so it is re-queued and told where it got to).
   - The final outcome is written exactly once and reported exactly once.
   - Restarts are recorded, and a cancel cascades.
   - Storage is SQLite with an append-only event trail.
2. **Notifications only for things that need the person** (`docs/notification-and-proactivity-qa.md`): an approval, a question, "needs your hands", a finished result that isn't empty, or a failed routine. Proactivity comes only from explicit triggers (a routine or a webhook), "not a hidden heartbeat that invents work".
3. **The daily brief** (`docs/proactive-routines.md`): one card, built without AI, posted only when there is something for the person. An empty brief is never posted.

## 2. What G2 changes

From [platform.md](platform.md) and the Even Hub docs:

| G2 fact | Consequence for long tasks |
| --- | --- |
| The plugin runs only while it is the open app; it cannot draw or alert when you switch away | **The work can't live on the glasses.** It runs on Kept's server; the lens is a window onto it |
| The WebView suspends in the background, and network calls stall | A job never depends on the plugin being connected. Every state is on the server and replayed when the lens reconnects |
| No push notifications for plugins | **Telegram is the push channel.** A finished job, a question or an approval goes to @KeptBot when the glasses are off |
| One small screen; text and up to 4 images | Progress has to be glanceable: a dot counter and one line, never a log |
| No speaker | Voice goes in and text comes out. You assign by speech; results are read |
| Ring and temple taps | Stopping a job, choosing an answer or approving a step is one tap |

So on G2, a Grok-Bot-style assistant means: **you speak a task, it runs on the server with nothing on the lens blocking you, you can check on it by voice or glance, and it finds you (lens or Telegram) only when it's done or needs you.**

## 3. Kept's design: Jobs

### Starting one

Hold, then say: "Research Acme before my Thursday call", "Draft a PRD outline for the pilot from my Notion notes", or "Catch me up on the launch". The router (one quick AI call, already used by Ask) decides between two paths:

- **A quick answer:** the existing Ask path, inline in at most about 8 s.
- **A job:** the lens confirms in under a second (`STARTED · Research Acme`) and goes back to what you were doing.

### The job record (OpenMausBot's contract, cut to one user)

`jobs` table:
- `id`, `kind`, `title`, `input`
- `status`: `queued`, `running`, `needs_input`, `done`, `failed` or `cancelled`
- `step` and `steps_max`
- `progress` (one line)
- `attempts`, `lease_until`
- `result` (summary lines, plus a Drive doc link)
- `error`, `created_at`, `updated_at`

`job_events` is an append-only trail.

- **A worker** claims a job with an atomic `UPDATE … WHERE status='queued'` and holds a lease while it runs. Two jobs run at once.
- **Every step is a checkpoint.** After a restart, a job whose lease has expired is re-queued and resumes from its last step, told what it has done so far (OpenMausBot's `continue`).
- **The final outcome is written exactly once,** in one transaction, and then announced once.
- **Caps:** at most 12 steps and 5 minutes per job, plus the existing daily AI-spend cap. Hitting a cap ends the job as `failed` with the reason, not silently.

### What a job does

A short plan-and-act loop over read-only tools:
- Calendar, Gmail, Telegram search
- Notion: search, pages, database queries
- Drive search and read
- Crustdata: company and person facts

It ends by writing **a Google Doc in `/Kept/research` or `/Kept/drafts`** and a 3-line summary.

The safety rules stay as they are:
- **Reading tools can't send.**
- **Writing to your own Drive is private, so it happens automatically.**
- **Anything another person would see becomes an approval card.**

### Asking the person in the middle

A job can park itself as `needs_input` with a question and 2–3 choices, for example "Which Acme: acme.com or acme.io?". The question appears as a card on the lens or in Telegram. Answering is one tap, and the job resumes.

### How it shows up

| Moment | Lens | Glasses off |
| --- | --- | --- |
| Running | The status line shows `● 1 job` | — |
| You ask "how's the Acme research?" | An Ask-style answer from the job record: `Step 3/6 · reading Notion` | — |
| Needs you | A question card with choices | @KeptBot message with buttons |
| Done | A `DONE` hero card, then a dense result card: 3 summary lines, the source count, and `Open doc` / `Send to…` | @KeptBot message with the summary and the doc link |
| Failed | One quiet line with the reason, and `Retry` | Message, only if it was a scheduled routine |
| Reopening the glasses | "Since you left: 2 done, 1 needs you" | — |

### Managing jobs by voice

- **"Stop the research"** cancels it.
- **"Also check their funding"** appends to the job's input; a running job picks it up at its next step.
- **"What's running?"** opens the Jobs page.

### Routines (Grok's "repeat it")

Routines take OpenBot's shape: *what · starts · does · until*. For example, "every weekday at 8:30, brief me on today's meetings". A routine is just a job created on a schedule, delivered to Telegram, and posted only when there's something to say (the OpenMausBot rule).

### One brain, many lanes

Grok's "chief of staff with specialists" maps onto job **kinds**: research, brief, draft, status, catch-up and routine. Each kind is a prompt plus a tool list, all on the same worker, queue and safety rules. It is not a fleet of processes.

## 4. Why this is the right call for the demo and the pitch

- **Judges:** "Read and write" (25%) extends to "delegate and come back". The wearer keeps talking while Kept works, and it's verifiable live: start a job, keep talking, and the DONE card arrives.
- **VCs:** this is the Grok Bot and Manus category, which is funded and hot, delivered on the one device where the phone is socially off-limits, with Telegram as the reach channel.
- **Reliability:** every state lives in SQLite, nothing depends on the lens staying connected, restarts resume, and each step is bounded.

## Sources

- [i10x: Grok Bot, xAI's always-on agent](https://i10x.ai/news/grok-bot-xai-always-on-ai-agent)
- [Eyerys: Grok Bot brings voice to long-running tasks](https://www.eyerys.com/articles/news/grok-bot-brings-voice-autonomous-ai-agents-letting-users-assign-and-manage-long-running-tasks)
- [Toolradar: What is Grok Bot](https://toolradar.com/blog/what-is-grok-bot)
- [Next AI Compare: Grok Bot explained](https://nextaicompare.com/articles/grok-bot-xai-always-on-agents/)
- [650 Group: always-on agent compute](https://650group.com/blog/grok-bot-always-on-agent-compute/)
- [beam.ai: Grok Bot for enterprise agents](https://beam.ai/agentic-insights/grok-bot-enterprise-ai-agents)
- [xAI docs: background tasks](https://docs.x.ai/build/features/background-tasks)
- OpenMausBot `docs/runtime-contract.md`, `docs/notification-and-proactivity-qa.md`, `docs/proactive-routines.md`, `docs/phone-push.md` (local reference project, Apache-2.0)
