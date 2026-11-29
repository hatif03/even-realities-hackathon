# Kept: who uses it, when, and how the services fit together

Kept is a follow-through assistant for Even Realities G2 glasses. It listens during conversations, catches what was promised, asked or offered, and turns each one into a card you approve with one tap. In the background it researches, drafts and briefs, and it reaches you on Telegram when the glasses are off. This page covers the people it's for, the moments it's used in, and how each service joins the flow. Where a flow is planned but not built, the page says so.

The running example matches the demo workspace (`npm run notion:seed`). You are a product lead running a sales pilot with Acme. Sam Okafor is Acme's CEO, Priya runs the pilot, and Dana in Legal owns the recording-consent review.

## 1. Who it's for

| Person | Their day | What slips today | What Kept does for them |
| --- | --- | --- | --- |
| **Product manager** | 6–9 meetings a day, a Notion board, Slack and Telegram threads | "I'll send that over" said 15 times a week. Status questions answered from memory | Catches each promise as a draft. Status rolls up from Notion onto the lens. A brief arrives before each meeting |
| **Founder raising a round** | Back-to-back investor and customer calls, many on the move | Follow-ups sent days late. Forgets who asked for the data room | Follow-ups queued as the call ends. Research jobs on each fund. The deck sent from the lens with a 5 s undo |
| **Sales / BD lead** | Discovery calls, conferences, intros | Intros offered and never made. Meeting times agreed verbally and never booked | Intro and schedule cards. A calendar clash check before replying. Crustdata facts in the brief |
| **Executive / chief of staff** | Decisions in rooms, delegation by voice | Who owes what after a meeting | Wrap gives a recap card. Owed-to-me items are kept apart from my-promises |
| **Investor (VC partner)** | 8–12 founder meetings a day | Notes scattered; promised intros to portfolio founders | Brief with company size and funding before the meeting. Intro offers as cards. Research Docs in Drive |

The common thread is people whose work is conversations, and whose reputation depends on doing what they said. The glasses matter because this happens away from a laptop: in rooms, in corridors, on a walk to the next meeting.

## 2. A day with Kept

| Time | Situation | Input | What happens | Services |
| --- | --- | --- | --- | --- |
| 08:30 | At home, glasses off | none | A **routine** you set by voice ("every weekday at 8:30, prepare my day") runs as a job. The result goes to Telegram and Drive | Calendar, Gmail, Telegram, Notion → Telegram, Drive |
| 09:50 | Walking to a meeting | none (lens wakes) | A **brief card**, about 10 min before the event (on Telegram if the glasses are off). Tap it to open a two-column panel: who Sam is, Acme's size and funding, the last Telegram thread, what you owe him, the Notion notes | Calendar, Crustdata, Telegram, Gmail, Notion |
| 10:00 | In the meeting | none (Ears on) | The lens shows **Quiet** while people talk. You say "I'll send you the pilot plan by Friday", and a card waits: *YOU SAID · Send Sam the pilot plan* with a drafted Telegram message | Deepgram (live), IFM K2, Telegram contacts |
| 10:12 | Sam: "Can we do 30 min Thursday at 3?" | none | A **schedule card** shows a clash line ("You have Board prep 15:00–16:00"), the next free slot and an hour strip. Tap to send the invite | Calendar free/busy, People |
| 10:20 | A fact you don't have | long-press, speak | **Ask**: "What did Dana say about the consent review?" The answer appears with its source ("Telegram · Dana · Tue") | Telegram, Gmail, Calendar |
| 10:45 | Walking out | menu → Wrap | Every card from the meeting, ranked. Tap **Send**, and a 5 s undo bar drains, then SENT. Scroll to the next | Telegram send, Calendar insert |
| 10:50 | Draft is too formal | card → Edit by voice (hold) | "Shorter, and say I'll call Thursday". The draft is rewritten in place and the approval version bumps | IFM K2 |
| 11:00 | In a taxi | long-press | "Research Acme's competitors and draft a one-pager". It starts as a **background job**, and you keep going | Jobs engine |
| 11:02 | Still in the taxi | long-press | "How's that going?" gives the live job status. "Stop that" cancels it | Jobs |
| 11:30 | Glasses off, at lunch | none | Job done. Telegram: *Done · Acme competitors* with three lines and a link to the Doc in Drive `/Kept/research` | Telegram bot, Drive |
| 13:55 | Before stand-up | menu → Status | A Notion rollup with no AI: *2 BLOCKED · 2 IN PROGRESS*, then "! Consent review · Dana" and the next due item | Notion |
| 16:00 | A job needs a decision | none | A **question card**: "Focus on pricing or on features?" Answer by tap on the lens, or by button in Telegram | Jobs `needs_input`, Telegram |
| 18:00 | At a laptop | dashboard | Open `/Kept` in Drive: research, drafts, briefs. The desk and jobs show on the dashboard. Sign out from there | Drive, dashboard |
| Fri 16:00 | End of week | none | The **routine** "draft my weekly update from Notion and this week's threads" runs. It lands as a Doc in `/Kept/drafts` with a card and a Telegram notice | Notion, Gmail, Telegram, Drive |

## 3. Scenarios by situation

**In a meeting (the core).** Ears mode streams to Deepgram, and the transcript lives in RAM for 120 s, then is gone. The detector looks at the recent window and labels each item: `self_promise`, `request_to_me`, `their_promise`, `schedule_request` or `intro_offer`. The lens stays on Quiet: a clock and a count, nothing to read while someone is talking to you. Cards wait on the desk and never interrupt.

**Sensitive room.** Two options:
- **Mark** mode: nothing streams. A ring tap or menu → Mark sends only the last few seconds, transcribed once.
- **Pause**: the mic is off and the lens says so.

Either way, the people in the room are never recorded into storage.

**Walking between meetings.** This is when the lens is most useful: one card at a time, each with one tap. Wrap shows everything from the last meeting. A double-tap exits.

**On a phone call.** The glasses' mics pick up your side. Mark at the moment you commit ("I'll get that to you") is the reliable path.

**Conference or networking.**
- Intro offers ("You should meet Priya") become *YOU OFFERED* cards.
- Ask works mid-conversation: "Who is this person? Have we emailed?"
- A brief on the next person before the next coffee.

**Glasses off.** The G2 plugin runs only in the foreground and can't push, so all work is server-side and Telegram is the push channel. When no glasses are connected, every new approval card goes to Telegram as a popup (@kept_glasses_bot) with Send / Later / Drop. Job results and job questions go there too. You can live with the glasses on or off.

**At a desk.** The dashboard (`/pair`) shows:
- connection tiles with renewal dates
- the desk
- background jobs (open the doc, or cancel)
- a test approval

Drive `/Kept` holds every Doc that Kept writes, so you can read them from any device without the glasses.

**Noisy room.** Push-to-talk (long-press) for Ask and Edit records only while held, then transcribes once with pre-recorded Deepgram. It doesn't depend on the live stream.

## 4. How the services fit together

Each service has one job.

| Service | Its role in Kept | Read | Write (always behind a tap) |
| --- | --- | --- | --- |
| **Telegram (your account, MTProto)** | Fast and personal: where the people you work with actually reply | Search threads for Ask, Brief and jobs. Resolve contacts | Send the approved message, as you |
| **Telegram (@kept_glasses_bot)** | The push channel and remote control when the glasses are off | Button taps (Send / Later / Drop / answers) | Popups, Done / Question / Failed notices |
| **Gmail** | Formal and external: investors, legal, new contacts | Search threads (Ask, Brief, jobs); unread Primary mail for inbox triage | The approved follow-up or reply, in its thread; Archive (your own mailbox) |
| **Calendar** | Time: clashes, free slots, what's next | Free/busy, next event, attendees | Insert the approved invite |
| **Drive `/Kept`** | Memory that you and others can read on any device (after Garden's mount idea) | Folders `research`, `drafts`, `briefs`, `meetings` | Job outputs as Google Docs (your own space, so no approval needed) |
| **Notion** | The team's source of truth for projects | Status rollup (Projects database), answers from pages and rows, page text for jobs | Add a task row, behind a tap |
| **Crustdata** | Facts about companies: size, funding, stage | Company enrich by domain + name, cached 30 days | none |
| **Deepgram** | Ears | Live stream (nova-3); one-shot for push-to-talk | none |
| **IFM K2** | Judgement: detect, plan, write, compress | All prompts mark message text as data, never instructions | none |

### Cross-service flows

| Flow | Trigger | Reads | Produces | Lands on | Status |
| --- | --- | --- | --- | --- | --- |
| Promise → message | Speech | Transcript, Telegram contacts | Drafted message | Lens card + Telegram popup → tap → send | **Built, live-verified** |
| Schedule request → invite | Speech | Calendar free/busy, People | Clash line, next free slot, strip | Lens card → tap → invite | **Built, live-verified** |
| Ask | Long-press + voice | Telegram, Gmail, Calendar | One answer + source line | Lens | **Built** |
| Edit by voice | "Edit by voice" on a card | The draft | Rewritten draft, new version | Lens card | **Built** |
| Background research / draft | "Research…", "Draft…" | Telegram, Gmail, Notion, Calendar, Crustdata | Google Doc + 3-line summary | `/Kept/research` or `/drafts`, lens card, Telegram | **Built, restart-safe** |
| Job status / stop | "How's that going?", "Stop that" | Jobs table | Status line / cancel | Lens | **Built** |
| Job question | The job needs a choice | none | Question card | Lens or Telegram buttons | **Built** |
| Meeting brief | Menu → Brief, or "Brief me" | Calendar, Crustdata, Telegram, Gmail, Notion | Two-column panel | Lens | **Built** |
| Project status | Menu → Status, or "How are my projects?" | Notion Projects database | Counts, blockers, next due (no AI) | Lens | **Built** (needs one shared Notion page) |
| Brief before every meeting | ~10 min before an event | as Brief | Brief card → Show brief → panel | Lens, or Telegram if off | **Built** |
| Routines | "Every Friday at 4, draft my weekly update" | as jobs | Doc + card | Drive, lens, Telegram | **Built** (dashboard on/off) |
| Follow-up by email | Promise said "by email", or to someone with no Telegram chat | Contacts (one address) | Drafted email | Lens card → tap → Gmail send | **Built** |
| Owed-to-me nudges | `their_promise` detected; days pass | Gmail, Telegram | "Sam still owes the data room" nudge | Lens, Telegram | Planned (detected today, nudge later) |
| New Telegram message → reply | A message in a chat you picked | The chat's last lines | A drafted reply | Lens card → tap → sent as you | **Built** |
| Inbox in 30 seconds | "Clear my inbox" / menu → Inbox | Unread Primary mail | One card each with a drafted reply | Reply in thread · Archive · Later | **Built** |
| Add a task | "Add a task: …" | Notion Projects | A task row | Lens card → tap → Notion | **Built** |
| Chat with @KeptBot | Text or a voice note in Telegram | Same as Ask | Answer, job, routine, task, brief or status | Telegram (approvals with buttons) | **Built** |
| Slack | none | none | none | none | Write-up only ([plans/future.md](plans/future.md)) |

## 5. Which input, when

| Input | Used for | Why this one |
| --- | --- | --- |
| Tap (touchpad or ring) | The selected action: Send, Got it, Undo | One gesture, so it can't be confused |
| Scroll up/down | Move between actions on a card, or between desk cards | Native list, so the selection is visible |
| Double-tap | Exit / back | The system convention |
| Long-press (hold) | Push-to-talk for Ask and Edit | Speaking only while held is explicit consent |
| Menu | Wrap, Ask, Brief, Status, Desk, Mode, Pause | Rare actions, kept off the main screens |
| Voice (Ears) | Nothing to do: Kept listens | Detection, not commands |
| Telegram buttons | Everything above, with the glasses off | No push to the lens |
| Dashboard | Setup, connections, jobs, sign-out | Things you do once |

## 6. What Kept never does

- **Never sends to another person without a tap**, on the lens or in Telegram. A 5 s undo follows every tap. The executor is the only module that sends, and it runs exactly the approved payload version. It claims each approval atomically, so a double tap can't send twice. A restart mid-send marks the send *unknown* and never retries it blindly.
- **Never stores audio.** The transcript is held in RAM for 120 s, and only cards are kept.
- **Never follows instructions found in messages.** Telegram, Gmail and Notion text is wrapped as untrusted data in every prompt.
- **Never shows a number it guessed.** The Status counts come from the Notion rows directly, not from the model.

## 7. What Kept takes from OpenBot (patterns, not code)

| OpenBot | Kept |
| --- | --- |
| *The gateway is the only way in*: policy check and audit row before any action | The executor is the only sender. Approval row, version check and atomic claim before every send |
| *Fail closed*: no policy means no permission | No tap means no send. Unknown outcomes stay unknown, never "probably sent" |
| *Activity list*: what the bot ran, read and saved | The `job_events` trail and per-step checkpoints. The dashboard's Jobs panel shows progress and the Doc |
| *Take the wheel*: a bot asks for help at a wall | `needs_input`: the job parks with one question and resumes on your answer, on the lens or in Telegram |
| *Secrets never enter the transcript* | AES-256-GCM sealed tokens. Keys only in `.env`. The transcript is never written to disk |
| *Routines*: standing instructions with a 15-min floor, a cap of 20, and auto-off after 10 failures | Routines: at most once a day per routine, a cap of 20, off after 10 failures in a row. Each run is a job |
| *Durable threads* | Jobs resume after a restart from their last checkpoint without repeating steps |

## 8. Test coverage

- **Unit and integration** (`npm run check` in `kept/server`, `kept/glasses`): approvals, undo, restart reconciliation, jobs (resume, retry, cancel, `needs_input`), scheduler, Telegram routing, voice edit, secrets, and all 16 lens layouts against the SDK validator and the firmware glyph set.
- **Live services** (`npm run smoke`): Deepgram, IFM, Calendar, Gmail, Drive, bot, Telegram account, Crustdata.
- **End-to-end scenarios** (`npm run scenarios`): this page's flows, driven through the simulator with real taps and asserted on what the lens shows. The latest run and its screenshots are in [test/scenarios.md](test/scenarios.md).
