<div align="center">

<img src="docs/media/banner.png" alt="Kept: promises, kept before the conversation ends. An AI assistant for Even Realities G2 glasses." width="100%">

**[Watch the demo (2:16)](docs/media/kept-demo.mp4)** · **[What it does](#what-it-does)** · **[How it works](#how-it-works)** · **[Try it](#try-it)** · **[Tests](#tests)** · **[Submission](SUBMISSION.md)**

Heads Up: Even Realities Hackathon · **AI Assistants & Work** + **Messaging & News** (+ Best Telegram integration)

</div>

## Kept

You say "I'll send you the deck tonight". Then the next meeting starts, and it never happens.

Kept listens through your **Even G2** glasses while you talk. It catches what you promised, what you were asked and what you offered. It gets the real action ready from your **Telegram, Gmail, Calendar, Drive and Notion**, and sends it only after **one tap** on the glasses or the R1 ring, followed by five seconds to undo. Between meetings it works like a chief of staff. It briefs you ten minutes before each meeting, triages your inbox, answers from your own notes, and runs research in the background. When the glasses are off, the same agent lives in Telegram.

<p align="center">
  <img src="docs/media/lens-tour.gif" alt="Kept on the G2 lens: a promise card, the 5-second undo, SENT, a schedule clash check, a brief, an inbox card and a Notion answer" width="720"><br>
  <sub>Real Even Hub SDK screens from the official simulator 0.9.5, captured by <code>npm run scenarios</code>.</sub>
</p>

## Who it's for

People whose work is conversations, and whose reputation depends on doing what they said: **product managers, founders, sales leads, executives and investors**. They run 6–12 meetings a day, mostly away from a laptop. Kept is built for the walk between meetings: one card at a time, one tap each.

## What it does

Every row is the hackathon's **read and write**: something worth a glance, then an action in seconds.

| On the lens you see… | …and you act | Under the hood |
| --- | --- | --- |
| **YOU SAID** · "Send Sam the pilot plan" with the drafted message | **Send** → 5 s undo → SENT, as you | Live speech (Deepgram) → commitment detector → Telegram chat or email address resolved |
| **THEY ASKED** · "Mon 15:00?" with an hour strip and the clash | **Hold 15:00** / send the invite | Calendar free/busy, next free slot |
| **BRIEF** · 10 min before a meeting | **Show brief**: who, the company, the last thread, what you owe | Calendar + Crustdata + Telegram + Gmail + Notion, one model call |
| **TELEGRAM** · Priya: "Can you share the pilot plan?" | **Send reply** (drafted) / Edit by voice | New messages, only from the chats you pick |
| **INBOX 1/3** · "DPA template for the consent review" | **Send reply** in thread / **Archive** / Later | Unread Primary mail; automated mail never gets a draft |
| An answer: "Blocked: needs the DPA template" · *Notion · Consent review* | Ask by holding the touchpad | Telegram, Gmail, Calendar and Notion, each answer cites its source |
| **STATUS** · 2 BLOCKED · 2 IN PROGRESS | Glance | Notion Projects database, counted with no AI |
| **ADD TASK** · "Send Dana the DPA template" | **Add** | A Notion row, behind the same tap |
| "Started: Research Notion" … **DONE** · 3-line summary | Keep walking | Durable background job → Google Doc in Drive `/Kept` |
| Routines: "every Friday at 4, draft my weekly update" | Say it once | Runs as a job on schedule; on/off on the dashboard |

**Glasses off?** Chat with **@KeptBot** on Telegram, by text or voice note: the same questions, jobs, briefs and tasks. Anything that would send asks there first, with Send / Later / Drop buttons.

## How it works

```mermaid
flowchart LR
  subgraph G2["Even G2 + R1 ring"]
    L[Lens plugin<br/>Even Hub SDK 0.0.16]
  end
  L -- "audio frames · taps · menu" --> S
  S -- "views (card, panel, undo, ambient)" --> L
  subgraph S["Kept server (Node 24, TypeScript)"]
    E[Ears<br/>Deepgram live + push-to-talk] --> D[Detector<br/>promises · requests · schedules · intros]
    D --> K[Desk<br/>cards + approval state machine]
    A[Agent<br/>one router for lens + Telegram] --> K
    J[Jobs<br/>checkpoints · resume · retry · questions] --> K
    R[Routines<br/>pre-meeting brief · schedules] --> J
    K -- "approved payload only" --> X[Executor<br/>the only module that sends]
  end
  X --> TG[Telegram<br/>as you, MTProto]
  X --> GM[Gmail]
  X --> GC[Calendar]
  X --> NO[Notion]
  J --> DR[Drive /Kept]
  B["@KeptBot<br/>chat · voice notes · approvals"] <--> A
```

- **One thing on screen.** Every lens screen is one card, panel or answer on the 576×288 canvas. Hierarchy comes from brightness alone, and a 5×7 dot-matrix face is used for the clock, codes and SENT. All 16 layouts pass the SDK validator and a firmware-glyph check ([design system](docs/hackathon/design/kept-ui.md)).
- **Approvals you can trust.** Each send moves pending → holding (5 s undo) → executing → sent. The executor sends exactly the approved version and claims it atomically, so a double tap can't send twice. After a crash mid-send the outcome is marked *unknown* and never blindly retried.
- **Long-running work on a foreground-only device.** G2 plugins can't run in the background or push, so jobs run on the server with per-step checkpoints. They resume after a restart without repeating steps, retry with backoff, park with a question, and finish on the lens, in Telegram and in Drive ([research](docs/hackathon/research/long-running-agents.md)).
- **Privacy.** Audio is never stored, and the transcript lives in RAM for 120 seconds. Tokens are sealed with AES-256-GCM. Message text is wrapped as untrusted data in every prompt.

### Inputs

| Input | Does |
| --- | --- |
| Tap (touchpad or R1 ring) | The selected action: Send, Undo, Got it |
| Scroll | Next action or next card |
| Hold (long-press) | Push-to-talk: Ask, or edit a draft by voice |
| Double-tap | Back / exit |
| Menu | Wrap · Ask · Brief · Status · Inbox · Desk · Mode · Pause |
| Voice | Nothing to say: Kept listens (Ears), or only when you tap (Mark) |
| Telegram | Everything above, with the glasses off |

## Try it

**On your G2 or in the simulator, with your own accounts (3 minutes):**
1. Install `kept.ehpk` from the **[latest release](https://github.com/hatif03/even-realities-hackathon/releases/latest)**.
2. Open Kept and type the code it shows at **https://13-205-215-243.sslip.io**. That creates your own private Kept, with a separate database per person.
3. Connect Google, Telegram and Notion on the dashboard.

**Run your own server.** Requirements: Node 24+. Full setup, environment and service notes: **[kept/README.md](kept/README.md)**.

```sh
cp kept/.env.example kept/.env        # add the keys you have; every service is optional except DEBUG_TOKEN
cd kept/server  && npm install && npm run dev        # http://localhost:8787 (dashboard + pairing)
cd kept/glasses && npm install && npm run dev        # the plugin (Vite)
cd kept/glasses && npm run simulate                  # official Even Hub simulator
```

The lens shows a pairing code. Type it on the dashboard, then connect Google, Telegram and Notion there. `npm run notion:seed` and `npm run demo:seed` load the demo story used in the video: a fictional Acme pilot, with mail from the reserved `acme.example` domain.

## Tests

| Command | What it proves |
| --- | --- |
| `npm run check` (server) | Approvals, undo, restart reconciliation, jobs (resume, retry, cancel, questions), routines, scheduler, Telegram and email routing, reply and inbox cards, secrets, HTTP + WebSocket end to end |
| `npm run check` (glasses) | All 16 layouts through the SDK validator, strict overflow and the firmware glyph set |
| `npm run smoke` | Live services: Deepgram, the model, Calendar, Gmail, Drive, the bot, the Telegram account, Crustdata |
| `npm run scenarios` | 22 flows with real taps through the simulator on the real stack, a screenshot of every step: **[latest run, 22/22](docs/hackathon/test/scenarios.md)** |

## Tracks

- **AI Assistants & Work** (core: Google Workspace and Notion): a brief before your next meeting, the inbox cleared one tap per mail, answers from your own notes, a reply to an email, and a task added by voice.
- **Messaging & News** (core: Telegram, as your account and as a bot): new messages only from the chats you pick, replies drafted by an AI agent and approved with a tap, and the whole agent as a Telegram chat. Also entered for **Best Telegram integration**.

## Built during the hackathon

All code in this repository was written from 23 Nov 2026; the first commit is 24 Nov. What existed before:

- **Platform:** the Even Hub SDK 0.0.16, the Even Hub simulator and CLI, and the plugin layout from Even Realities' MIT [evenhub-templates](https://github.com/even-realities/evenhub-templates).
- **Libraries:** `ws`, `telegram` (GramJS), Vite and TypeScript.
- **APIs:** Deepgram, IFM K2 (an OpenAI-compatible model), Google Calendar, Gmail, Drive and People, the Telegram Bot API and MTProto, the Notion API, and Crustdata.
- **Ideas, not code:**
  - Kept Drive's folder design comes from Garden, an earlier project by the same author.
  - The approval gateway, routine limits and activity trail are patterns from CopilotKit's OpenBot (MIT).
  - The job runtime contract and crash guard are patterns from OpenMausBot.
  - See [archive/README.md](archive/README.md).

## Repository

```text
kept/            the product: server/, glasses/ (Even Hub plugin), shared/
docs/hackathon/  plan, PRD, use cases, design system, research, test runs
SUBMISSION.md    the DoraHacks text: description, tracks, feature requests
```

More: [use cases and scenarios](docs/hackathon/use-cases.md) · [PRD](docs/hackathon/plans/kept-prd.md) · [what's next](docs/hackathon/plans/future.md)

License: [MIT](LICENSE). Never commit `kept/.env`; it holds every key, and git ignores it.
