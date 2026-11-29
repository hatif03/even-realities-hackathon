# Kept: DoraHacks submission

Text for the BUIDL form on [Heads Up: Even Realities Hackathon](https://dorahacks.io/hackathon/even-realities/detail). Paste it as is, or trim it.

## Name and tagline

**Kept**: Promises, kept before the conversation ends. An AI chief of staff on your Even G2 glasses.

## Tracks

- Main: **AI Assistants & Work** (core: Google Workspace (Gmail, Calendar, Drive) and Notion)
- Second: **Messaging & News** (core: Telegram, as your account and as a bot)
- Special prize: **Best Telegram integration**

## Short description

**The problem.** Most of what slips at work is said out loud: "I'll send you the deck tonight", "can we do Thursday at 3?", "you should meet Priya". People who spend their day in meetings make dozens of these small promises a week. By the next meeting they've forgotten most of them. Phones and laptops are useless mid-conversation, and note-takers produce transcripts, not follow-through.

**Who it's for.** Product managers, founders, sales leads, executives and investors: people with 6–12 conversations a day who are judged on doing what they said.

**How it works.** Kept runs on Even G2 glasses (Even Hub plugin) with a small server.

- **Listening:** while you talk it listens (speech is never stored) and catches what you promised, were asked, or offered. It turns each one into a card with the real action ready: a drafted Telegram message or email to the right person, or a calendar invite checked against your free/busy.
- **Approval:** you glance, tap once on the glasses or the R1 ring, and get five seconds to undo. Then it's sent, as you. Nothing ever goes out without that tap.
- **Between meetings,** the same agent:
  - briefs you 10 minutes before each meeting, using Calendar, Gmail, Telegram, Notion and Crustdata
  - clears your inbox one card per email (reply in thread, archive, later)
  - shows new Telegram messages from the chats you pick, with a reply already drafted
  - answers questions from your own notes, citing its source
  - adds tasks to Notion
  - runs research and drafting in the background. The jobs survive restarts and land as Google Docs in Drive `/Kept`.
- **Routines:** "every Friday at 4, draft my weekly update" runs on schedule.
- **Glasses off:** chat with @KeptBot on Telegram by text or voice note. It does everything the lens does, with Send / Later / Drop buttons.

**Read and write.** Every screen is one thing that matters, followed by one action:
- Send the reply.
- Hold the slot.
- Archive the mail.
- Add the task.
- Show the brief.

**Engineering.**
- Sends are exactly-once and restart-safe, through one executor that only runs approved payloads.
- Durable jobs use checkpoints.
- All 16 lens layouts are validated against the SDK and the firmware font.
- An end-to-end test drives the official simulator with real taps on the live stack.

## Links

- Repository: https://github.com/hatif03/even-realities-hackathon (setup in `README.md` and `kept/README.md`)
- Demo video (2:16, Even Hub simulator 0.9.5, recorded live with real Telegram, Gmail, Calendar, Notion and Docs): `docs/media/kept-demo.mp4` in the repo. Upload it to YouTube and paste the link here.
- Packaged build: https://github.com/hatif03/even-realities-hackathon/releases/latest (`kept.ehpk`; also attach it to the form). It connects to the hosted server https://13-205-215-243.sslip.io, where every person who pairs gets their own private Kept and connects their own Google, Telegram and Notion.
- Latest end-to-end run with screenshots: `docs/hackathon/test/scenarios.md`

## Feature requests (things the APIs were missing)

1. **Even Hub SDK: show a card while the plugin is in the background.** A plugin can only draw while it's in the foreground, and the server can't push to the lens. Kept had to use a Telegram bot as its push channel. A permissioned "post a card to the glasses" API would let a proactive assistant reach the wearer the moment something matters, like a brief before a meeting or a reply that needs approval.
2. **Even Hub SDK: a "wearer is speaking" flag on microphone frames.** The glasses' mic array could tell the wearer's voice from the person opposite. Today "I'll send it" and "they'll send it" can't be told apart from audio, so attribution relies on wording. A per-frame flag would make commitment detection, and any meeting assistant, much more accurate.
3. **Even Hub SDK: text measurement and the published firmware glyph set.** A 1 px overflow draws a scrollbar, list items cap at 63 bytes, and common symbols (✓ ✔ ☐ ✕ ⏸) don't render. We built our own overflow and glyph checks to stay inside these limits. A `measureText(text, size)` call and a documented glyph table would save every team that work.
4. **Telegram: a scoped, user-granted bot permission for selected chats.** To read new messages and reply as the user, Kept needs a full MTProto user session from my.telegram.org. A consent screen letting a bot read and send in chats the user picks, revocable at any time, would make assistants like this safer and simpler to ship.
5. **Notion API: let an integration create its own top-level page, or request access to one, during setup.** Every Notion integration starts with zero access until the user finds ••• → Connections and shares a page. It was the one setup step our tester couldn't complete alone. An in-flow "choose a page or create one" grant, like OAuth's page picker but for internal integrations, would remove that wall.

## What existed before 23 Nov

The full list is in [README.md](README.md#built-during-the-hackathon). In short: all code here was written during the hackathon (first commit 24 Nov). It builds on the Even Hub SDK, simulator and templates, open-source libraries (ws, GramJS, Vite, TypeScript) and existing APIs (Deepgram, an OpenAI-compatible model from IFM, Google Workspace, Telegram, Notion, Crustdata). Design ideas come from Garden (the author's earlier project), OpenBot and OpenMausBot (patterns only).

## Safety and data

- Demos use fictional data: an "Acme" pilot, with mail from the reserved `acme.example` domain inserted into the inbox (never sent). In the recording, sends go to the wearer's own Saved Messages. No real person's messages appear in the video or the screenshots.
- No funds, no trading, no financial advice.
- No keys in the repository. Everything secret lives in `kept/.env`, which git ignores; the history was scanned clean.

## Checklist

- [x] Public repository with a README that explains setup
- [x] Built during the hackathon; prior work listed in the README
- [x] Core integration on the track's apps (Google Workspace, Notion, Telegram)
- [ ] Demo video ≤ 3 min uploaded (YouTube or Loom), link pasted in the form
- [ ] Short description pasted (above)
- [ ] Feature requests pasted (above)
- [ ] `.ehpk` attached (optional)
- [ ] Submitted before 29 Nov 23:59 Dubai (30 Nov 01:29 IST)
