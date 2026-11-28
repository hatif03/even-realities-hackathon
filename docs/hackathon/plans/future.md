# After the hackathon: what's next for Kept

Written 29 Nov 2026. These are deliberately out of the submission. Each section says what it is, who it helps, how it would work, and why it waited.

## Slack

**Who it helps:** product managers and engineering leads, whose decisions, asks and status live in Slack channels rather than email. A PM's day is meetings plus Slack, and Slack is where "can you send me the deck?" and "where's the launch at?" actually get asked.

**How it would work in Kept:**

| Feature | Slack's part |
| --- | --- |
| **Waiting on you** | Kept watches channels and DMs for messages that mention you or ask you something. Each becomes a lens card with a drafted reply, and a tap posts it as you (`chat.postMessage` with a user token, through the approval and undo path) |
| **Catch-up** | "Catch me up on #launch" gives 3 lines on what changed since you last looked, plus the threads that need you. It runs as a background job; the summary arrives as a card |
| **Promises** | "I'll post the numbers in #launch" said in a meeting becomes a card with the draft, and a tap posts it |
| **Ask** | Slack search joins Telegram, Gmail, Calendar and Notion as an answer source ("what did Priya decide about pricing?") |
| **Status updates** | "Post my standup to #team" drafts from your calendar, Notion and promises; you approve it on the lens |

**How it would be built:**
- **API:** the official Slack Web API (`conversations.history` / `replies`, `search.messages`, `users.info`, `chat.postMessage`) with a user OAuth token.
- **Login:** a per-user "Connect Slack" OAuth button on the dashboard, with the token sealed like Google's.
- **Command shapes:** from the agent-slack reference project (MIT): compact message records, thread expansion, search filters.
- **Writes:** only through Kept's executor, after a tap.

**Why it waited:**
- **Time.** It's a fourth integration with its own app setup and workspace consent, and we had a day.
- **API terms.** Since 29 May 2025, a *commercially distributed* Slack app outside the Slack Marketplace gets `conversations.history` / `replies` at **1 request per minute and 15 messages per call**. Internal, customer-built apps keep the normal limits.
  - A private Kept install per workspace (internal app) works fine.
  - Kept as a product needs Slack Marketplace approval, which is the real go-to-market step.
  - Until then, Kept would read Slack through Events API pushes (`message.*`) rather than polling history, which these limits don't affect.

Sources: [Slack: rate limit changes for non-Marketplace apps (29 May 2025)](https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps), [Slack: 2025 terms and rate-limit FAQ](https://api.slack.com/changelog/2025-05-terms-rate-limit-update-and-faq), [Slack Web API rate limits](https://docs.slack.dev/apis/web-api/rate-limits).

## Errand runner (browser tasks)

The Playwright runner on a CreateOS sandbox, as designed in [kept-prd.md §7.5](kept-prd.md): book, register or download from a portal, behind the commit gate. It reuses the Jobs engine (each errand is a job), so most of the plumbing exists once Jobs ship.

## Hosting and real hardware

- **Host the server on CreateOS** with a stable HTTPS origin, so the plugin can be packed (`.ehpk`) with a real network whitelist.
- **On G2 and R1:**
  - Check long press, the ring source, `isWearing` pausing, brightness steps outdoors, and the 4 Hz text upgrades.
  - Check the store-review rule: the core flow on glasses plus ring with the phone locked.

## Product

- **Gmail inbound:** waiting-on-you and owed-to-me from email threads.
- **Owed-to-me nudges:** "Sam's data room is 2 days late" with a drafted nudge.
- **Routines editor** on the dashboard (what · starts · does · until).
- **Telegram Stars** billing inside a Mini App.
- **A phone-only tier:** the Telegram bot without glasses, as the top of the funnel.
- **Google verification (CASA)** for public launch beyond 100 test users.
