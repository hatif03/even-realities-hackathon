# Kept: DoraHacks BUIDL, field by field

Answers for the "Create a new Build" form on [Heads Up: Even Realities Hackathon](https://dorahacks.io/hackathon/even-realities/detail). Copy each block into its field.

| Field | What to enter |
| --- | --- |
| **Logo** | Upload `docs/media/logo.png` (rounded square). If the form crops to a circle, use `docs/media/logo-round.png` |
| **Name** | `Kept` (KeptBot is the name of its Telegram bot) |
| **Brief description** | `Promises, kept before the conversation ends: an AI chief of staff on Even G2 glasses that turns what you say into actions you approve with one tap.` |
| **Tags** | `AI Agent`, `Smart Glasses`, `Even Realities G2`, `Telegram`, `Google Workspace`, `Notion`, `Productivity`, `Voice` |
| **Team info** | Solo. Your name and role, e.g. *Hatif Osmani · design, engineering, product* |
| **GitHub** | `https://github.com/hatif03/even-realities-hackathon` |
| **Video** | Your YouTube link (`docs/media/kept-demo.mp4`, 2:16) |
| **Website** | `https://hatif03.github.io/even-realities-hackathon/` |
| **Other** | `https://github.com/hatif03/even-realities-hackathon/releases/latest` (the `.ehpk`) |
| **Tracks** (later in the form) | **AI Assistants & Work** (main) and **Messaging & News**; also Best Telegram integration |

## Description (paste into the editor; it accepts Markdown)

```markdown
## The problem
Most of what slips at work is said out loud: "I'll send you the deck tonight", "can we do Thursday at 3?", "you should meet Priya". People whose day is meetings make dozens of these promises a week and forget most of them by the next meeting. Phones are useless mid-conversation, and note-takers produce transcripts, not follow-through.

## Who it's for
Product managers, founders, sales leads, executives and investors: people with 6–12 conversations a day who are judged on doing what they said.

## How it works
Kept runs on Even G2 glasses as an Even Hub plugin, with a small server.
1. **It listens.** While you talk, Kept catches what you promised, were asked or offered. Speech is never stored.
2. **It prepares the real action.** A drafted Telegram message or email to the right person, or a calendar invite already checked against your free/busy.
3. **You approve in one tap.** A tap on the glasses or the R1 ring, then five seconds to undo. Then it's sent, as you. Nothing ever leaves without that tap.

## Key features
- **Brief before every meeting.** Ten minutes out: who they are, where things stand, what each side owes (Calendar, Gmail, Telegram, Notion, Crustdata).
- **Promises → actions.** Telegram messages, emails in the right thread, and calendar holds, each behind one tap and a 5-second undo.
- **Messages that need you.** New Telegram messages from the chats you pick arrive with the reply drafted. You edit by voice and send.
- **Inbox in 30 seconds.** One card per email: reply in the thread, archive, or later. Automated mail never gets a draft.
- **Ask your own work.** Hold to talk. Answers come from your Gmail, Telegram, Calendar and Notion, and name their source.
- **Tasks by voice.** "Add a task…" becomes a row on your Notion board.
- **Hand off long work.** Research and drafts run as background jobs that survive restarts and land as Google Docs in Drive.
- **Its own computer.** When a task needs one, the agent spins up a CreateOS sandbox to read public web pages or run a script, then deletes it. Your accounts never go there.
- **Routines.** "Every Friday at 4, draft my weekly update."
- **Glasses off?** Chat with @KeptBot on Telegram by text or voice note. Anything that would send asks first, with buttons.

## Try it
Install `kept.ehpk` from the [latest release](https://github.com/hatif03/even-realities-hackathon/releases/latest), open Kept, and type the code it shows at https://13-205-215-243.sslip.io. That gives you your own private Kept: connect your Google, Telegram and Notion on the dashboard. Setup, local runs and tests are in the [README](https://github.com/hatif03/even-realities-hackathon#readme).

## Tech stack
- **Glasses:** Even Hub SDK 0.0.16 plugin in TypeScript and Vite. 16 lens layouts are validated against the SDK and the firmware glyph set.
- **Server:** Node 24 and TypeScript, SQLite and WebSockets.
- **Approvals:** an approval state machine with exactly-once sends.
- **Background work:** durable jobs with checkpoints, and routines.
- **Kept's computer:** CreateOS sandboxes, borrowed per task.
- **Speech and AI:** Deepgram (speech) and the IFM K2 model (OpenAI-compatible).
- **Integrations:** Google Workspace (Gmail, Calendar, Drive, People), Telegram (your account via MTProto, plus a bot), the Notion API and Crustdata.
- **Hosting:** a multi-user server on AWS Lightsail where each person gets a private space.
- **Tests:** 22/22 end-to-end scenarios driven through the official simulator with real taps, plus self-checks and live service smoke tests.

## Hackathon notes
- **Tracks:** AI Assistants & Work (Google Workspace, Notion) and Messaging & News (Telegram). Also entered for Best Telegram integration.
- **Built during the hackathon** (first commit 24 Nov). What existed before is listed in the README.
- **Safety:**
  - No funds and no trading.
  - Nothing sends without a tap. Audio is never stored. Tokens are sealed at rest.
  - The demo uses fictional data (an "Acme" pilot and the reserved acme.example domain).
```

## Feature requests (things the APIs were missing)

1. **Even Hub SDK: show a card while the plugin is in the background.** A plugin can only draw while it's in the foreground, and the server can't push to the lens. Kept had to use a Telegram bot as its push channel. A permissioned "post a card to the glasses" API would let a proactive assistant reach the wearer the moment something matters, like a brief before a meeting or a reply that needs approval.
2. **Even Hub SDK: a "wearer is speaking" flag on microphone frames.** The glasses' mic array could tell the wearer's voice from the person opposite. Today "I'll send it" and "they'll send it" can't be told apart from audio, so attribution relies on wording. A per-frame flag would make commitment detection, and any meeting assistant, much more accurate.
3. **Even Hub SDK: text measurement and the published firmware glyph set.** A 1 px overflow draws a scrollbar, list items cap at 63 bytes, and common symbols (✓ ✔ ☐ ✕ ⏸) don't render. We built our own overflow and glyph checks to stay inside these limits. A `measureText(text, size)` call and a documented glyph table would save every team that work.
4. **Telegram: a scoped, user-granted bot permission for selected chats.** To read new messages and reply as the user, Kept needs a full MTProto user session from my.telegram.org. A consent screen letting a bot read and send in chats the user picks, revocable at any time, would make assistants like this safer and simpler to ship.
5. **Notion API: let an integration create its own top-level page, or request access to one, during setup.** Every Notion integration starts with zero access until the user finds ••• → Connections and shares a page. It was the one setup step our tester couldn't complete alone. Kept's hosted server now uses a public OAuth connection, whose page picker solves this; an in-flow "choose a page or create one" grant for API-token connections would remove the wall for everyone running their own.

## Safety and data

- The demo uses fictional data: an "Acme" pilot, with mail from the reserved `acme.example` domain inserted into the inbox (never sent). While recording, sends could only land in a Telegram group of the wearer's own. No real person's messages appear in the video or the screenshots.
- No funds, no trading, no financial advice.
- No keys in the repository. Everything secret lives in `kept/.env`, which git ignores; the history was scanned clean.

## Checklist

- [x] Public repository with a README that explains setup and testing
- [x] Built during the hackathon; prior work listed in the README
- [x] Core integration on the track's apps (Google Workspace, Notion, Telegram)
- [x] Demo video under 3 minutes (`docs/media/kept-demo.mp4`, 2:16)
- [ ] Video uploaded to YouTube; link pasted in the form
- [ ] Description and feature requests pasted (above)
- [ ] `.ehpk` linked (release) or attached
- [ ] Submitted before 29 Nov 23:59 Dubai (30 Nov 01:29 IST)
