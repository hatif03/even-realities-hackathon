<div align="center">

<img src="docs/media/banner.png" alt="Kept: promises, kept before the conversation ends. An AI assistant for Even Realities G2 glasses." width="100%">

**[Watch the demo (2:16)](docs/media/kept-demo.mp4)** · **[What it does](#what-it-does)** · **[How it works](#how-it-works)** · **[Try it (hosted or local)](#try-it)** · **[What to try](#what-to-try)** · **[Tests](#tests)** · **[Submission](SUBMISSION.md)**

Heads Up: Even Realities Hackathon · **AI Assistants & Work** + **Messaging & News** (+ Best Telegram integration)

</div>

## Kept

You say "I'll send you the deck tonight". Then the next meeting starts, and it never happens.

Kept listens through your **Even G2** glasses while you talk. It catches what you promised, what you were asked and what you offered. It gets the real action ready from your **Telegram, Gmail, Calendar, Drive and Notion**, and sends it only after **one tap** on the glasses or the R1 ring, followed by five seconds to undo. Between meetings it works like a chief of staff. It briefs you ten minutes before each meeting, triages your inbox, answers from your own notes, and runs research in the background. When the glasses are off, the same agent lives in Telegram.

<p align="center">
  <img src="docs/media/lens-tour.gif" alt="Kept on the G2 lens: a promise card, the 5-second undo, SENT, a schedule clash check, a brief, an inbox card and a Notion answer" width="720"><br>
  <sub>Real Even Hub SDK screens from the official simulator 0.9.5, captured by <code>npm run scenarios</code>.</sub>
</p>

### The working app, on the hosted server

A fresh space on https://13-205-215-243.sslip.io, set up exactly as a judge would: the released `kept.ehpk` bundle in the simulator, paired by code, Google and Notion connected by signing in.

<table>
  <tr>
    <td width="50%"><img src="docs/media/lens-pair.png" alt="The lens shows a six-digit code and the address to type it at"><br><sub><b>1 · Pair.</b> The glasses show a code; type it at the address on the lens.</sub></td>
    <td width="50%"><img src="docs/media/lens-status.png" alt="STATUS · Projects · 7 items: 2 blocked, 2 in progress, 1 not started, 2 done, with the blockers named"><br><sub><b>2 · Ask.</b> "What's on my Notion board?" seconds after connecting Notion with Kept's starter.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/notion-connect.png" alt="Notion's own Connect with Kept screen, offering Kept's starter template or a page picker"><br><sub><b>Connect Notion.</b> Notion's own screen: copy Kept's starter, or pick your pages.</sub></td>
    <td width="50%"><img src="docs/media/lens-card.png" alt="A TEST card on the lens with Send, Later and Drop"><br><sub><b>3 · Approve.</b> <b>Test approval</b> on the dashboard puts a card on the lens. One tap sends.</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/media/dashboard.png" alt="The Kept dashboard: glasses connected, Google connected, Notion connected, one card waiting on the desk" width="640"><br><sub>The dashboard for that space: glasses live, Google and Notion connected, the test card waiting.</sub></p>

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
| "Read Notion's pricing page and work out what 20 seats cost a year" | Keep walking | **Kept's own computer**: the job borrows a CreateOS sandbox, reads the page and runs a script there, then deletes the sandbox |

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
- **Its own computer.** When a task needs a real machine (public web pages, a calculation), any agent borrows a fresh CreateOS sandbox, uses it and deletes it. The sandbox never holds your accounts, and what comes back is treated as untrusted text. Ask on the lens, @KeptBot and routines all hand such work to background tasks, which have the computer. At most 2 sandboxes run at once on a server.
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

There are two ways to try Kept. **A** takes about 3 minutes and uses the hosted server. **B** runs everything on your machine, with your own keys.

### A. The hosted server, with your own accounts (≈ 3 minutes)

Every person who pairs with https://13-205-215-243.sslip.io gets **their own private Kept**: a separate database, with cards, jobs and connections nobody else can see.

1. **Get Kept on your glasses or in the simulator.**
   - **G2:** install `kept.ehpk` from the **[latest release](https://github.com/hatif03/even-realities-hackathon/releases/latest)**, using the Even Hub developer tools or the Even app.
   - **Simulator** (no glasses needed; Node 24+):
     ```sh
     git clone https://github.com/hatif03/even-realities-hackathon.git && cd even-realities-hackathon/kept/glasses
     npm install
     echo "VITE_KEPT_SERVER=https://13-205-215-243.sslip.io" > ../.env
     npm run dev          # leave running
     npm run simulate     # in a second terminal: the official Even Hub simulator opens
     ```
2. **Pair.** The lens shows a six-digit code. Open **https://13-205-215-243.sslip.io** on your phone or laptop and type it. The glasses connect, and the dashboard signs you in.
3. **Connect your accounts** on the dashboard. Each is optional:
   - **Google** (Calendar, Gmail, Drive): click **Connect**. Google warns the app isn't verified yet: choose *Advanced → Go to sslip.io (unsafe)*, then scroll down and **Continue**.
   - **Telegram account:** **Log in** with your phone number, then the code Telegram sends you, then your 2FA password if you use one.
   - **Notion:** click **Connect Notion**. On Notion's screen, keep **Use a template provided by the developer** to copy *Kept starter* (a Projects board and two notes pages, all fictional) into your workspace, or choose **Select pages** to use your own. A database named like *Projects* powers Status and "add a task".
4. **Try it.** See [What to try](#what-to-try) below.

### B. Run everything yourself

**You need:** Node 24+ and Git. Windows, macOS and Linux all work.

**1. Clone and install**

```sh
git clone https://github.com/hatif03/even-realities-hackathon.git
cd even-realities-hackathon/kept
cp .env.example .env
(cd server && npm install) && (cd glasses && npm install)
```

**2. Fill in `kept/.env`.** Two values are required; the rest switch features on.

| Variable | Required? | Where to get it | Unlocks |
| --- | --- | --- | --- |
| `KEPT_ENC_KEY` | **yes** | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` | Sealing stored tokens (AES-256-GCM) |
| `DEBUG_TOKEN` | **yes** | Any long random string | The test routes (`/dev/*`) and the test suites |
| `IFM_API_KEY`, or `LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL` | for anything smart | [IFM](https://docs.ifm.ai), or any OpenAI-compatible provider, e.g. `LLM_BASE_URL=https://api.openai.com/v1` with `LLM_MODEL=gpt-4o-mini` | Detection, drafts, Ask, briefs, jobs |
| `DEEPGRAM_API_KEY` | for speech | [console.deepgram.com](https://console.deepgram.com) (free credits) | Live listening, push-to-talk, Telegram voice notes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Google | See step 5 | Calendar, Gmail, Drive, contacts |
| `TG_BOT_TOKEN` | for the bot | [@BotFather](https://t.me/BotFather) → `/newbot` | Approvals and chat when the glasses are off |
| `TG_API_ID`, `TG_API_HASH` | for your Telegram account | [my.telegram.org](https://my.telegram.org) → API development tools | Reading the chats you pick, sending as you |
| `NOTION_TOKEN` | for Notion | [app.notion.com/developers/connections](https://app.notion.com/developers/connections) → **New connection** → **API token**; then share a page with it (••• → Connections) | Status, answers from notes, tasks |
| `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` | optional | Same page → **New connection** → **OAuth**, any workspace, redirect URI `<KEPT_PUBLIC_URL>/oauth/notion/callback` (HTTPS only, so for a hosted server) | The **Connect Notion** button, so each person signs in with their own Notion |
| `CRUSTDATA_API_KEY` | optional | [crustdata.com](https://crustdata.com) | Company facts in briefs and research |
| `CREATEOS_API_KEY` | optional | CreateOS dashboard (sign the `createos` CLI in with it) | Kept's own computer: sandboxes for web reading and code |

**3. Start the three parts** (three terminals, from `kept/`):

```sh
cd server  && npm run dev       # the Kept server: http://localhost:8787 (dashboard and pairing)
cd glasses && npm run dev       # the glasses plugin (Vite, http://localhost:5173)
cd glasses && npm run simulate  # the official Even Hub simulator; it loads the plugin
```

**4. Pair.** The lens shows a code. Open <http://localhost:8787>, type the code, and the dashboard signs in for 30 days.

**5. Connect your services** from the dashboard tiles:
- **Google:**
  1. In [Google Cloud](https://console.cloud.google.com), create a project and enable the Gmail, Google Calendar, Google Drive and People APIs.
  2. On **Google Auth Platform**, choose **Audience: External** and add yourself as a test user.
  3. Under **Clients**, create a **Web application** client with the redirect URI `http://localhost:8787/oauth/google/callback`.
  4. Put its ID and secret in `.env`, restart the server and click **Connect**.
- **Telegram:**
  - The bot: click **Link** and press Start in the chat that opens.
  - Your account: click **Log in**, then enter your phone number, the code and your password if you use 2FA.
  - On the dashboard, under *Telegram chats on your lens*, list the chats whose new messages Kept should draft replies for.
- **Notion:** share one page with your integration (••• → Connections). `npm run notion:seed` in `server/` then fills it with the demo Projects board and notes.

**6. Load the demo story (optional).** Run `npm run demo:seed -- --meeting-in=10` in `server/`. It adds a fictional "Acme pilot" to your Google account:
- three unread emails from the reserved `acme.example` domain, inserted and never sent
- a meeting 10 minutes out, with no invites sent

`--clean` removes them.

**7. Package your own `.ehpk`.** For real G2 glasses the server must be reachable over HTTPS. Set `VITE_KEPT_SERVER=https://your-host` in `.env`, then run `npm run pack` in `glasses/`. The network whitelist follows that setting. To host one server for several people, run it with `KEPT_MULTI=1`, which gives each person who pairs a private space.

### What to try

| Do this | You should see |
| --- | --- |
| Say *"I'll send you the pilot plan by Friday"*. Without a microphone, use the curl below | A **YOU SAID** card with the message drafted. Tap **Send**, then a 5-second undo bar, then SENT |
| Say *"Can we do 30 minutes tomorrow at 3?"* | A **THEY ASKED** card that checks your calendar for a clash and offers a **Hold** |
| Hold the touchpad (in the simulator: long-press) and ask *"What's on my calendar tomorrow?"* | An answer that names its source |
| Menu → **Brief** / **Status** / **Inbox** | The next meeting's brief / your Notion projects / one card per unread email |
| Ask *"Research Notion and draft a one-pager on how they price teams"* | *Started*, and later a **DONE** card, with a Google Doc in Drive `/Kept/research` |
| Ask *"Every Friday at 4 pm, draft my weekly update"* | A routine, listed on the dashboard |
| Ask *"What's on my Notion board?"* | Your projects: what's blocked, in progress and due |
| Run it yourself (B) with a bot token, and message your bot *"What's blocked on my projects?"* | An answer in Telegram; anything that would send comes with Send / Later / Drop |

To test without a microphone, or to script it, inject speech with your `DEBUG_TOKEN`:

```sh
curl -X POST localhost:8787/dev/say -H "authorization: Bearer $DEBUG_TOKEN" -H "content-type: application/json" \
     -d '{"text":"I will send you the pilot plan by Friday.","role":"self"}'
```

### Troubleshooting
- **`KEPT_ENC_KEY must be 32 bytes, base64`:** generate one with the command in the table above.
- **Google says "access blocked":** add your account as a test user, or publish the app (Google Auth Platform → Audience).
- **Status says "no Projects database":** on the hosted server, click **Reconnect** under Notion and keep Kept's starter (or select the page that holds your board); new pages can take a minute to show up. Running locally, share a page with your API-token connection, then run `npm run notion:seed`.
- **The lens says "Server unreachable":** the server isn't running, or `VITE_KEPT_SERVER` points somewhere else. The lens retries on its own.
- **Driving the simulator by script:** its automation API is on `:9898`, and `POST /api/input` needs `content-type: application/json`. Full details are in [kept/README.md](kept/README.md).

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
