# A trading session on the glasses

Working note, 23 November 2026. This describes an idea. The name, the venue, and how much the agent is allowed to say are still open.

A person opens one session and leaves it open. The glasses show the position they already hold, a short sparkline, and the result of the session. Our server watches that position. When a rule they wrote earlier becomes true, the same card turns into one question. They can talk to the agent about that question. The agent rewrites the draft, explains it, or prepares a different allowed action. A tap is the only thing that sends.

The two people this is for:

- A trader who already has a book open. They set the rule and the size at the desk, then stand up. They want the question waiting when the market moves, and they want to change the size without taking out a phone.
- A working professional who holds something and is now in a meeting or on the way somewhere. They want to know they are fine. They talk to the agent only when the card asks, and only because they wrote that rule beforehand.

Both of them already know the position. The glasses are there so they do not have to reconstruct it from two apps.

## What the glasses actually accept

Checked against the Even Hub docs for display, device APIs, and the contextual menu (pages last updated August–October 2026). The screen can be more interactive than a single yes or no. It still has one finger-sized target.

The page is a 576×288 green canvas. A page holds at most 8 text or list containers and 4 images. Exactly one container receives touch. Text can change in place. A list cannot: changing its rows rebuilds the page, and a rebuild flickers, so the list stays a short set of actions and the live numbers stay in text.

| Input | What the hardware does | What this session uses it for |
| --- | --- | --- |
| Swipe up, swipe down | Moves the highlight on a list | Moves through the actions on the card |
| Single press | Activates the highlighted row. A press can arrive with an empty event value, so empty counts as a press | Runs that action. The send row is the only press that submits |
| List, up to 20 rows, 64 characters each | Native highlight and scroll | The controls on the card |
| Contextual menu | Tap, then a long press. Up to 10 app items, between the system rows Display off, Brightness, and Close. A choice is one event, then the menu closes | Session shortcuts that are not already on the card |
| Glasses mic, or the phone mic | Raw 16 kHz mono audio while capture is on. Speech-to-text is ours | A phrase that edits the draft or asks for a reason. The card shows “Listening” while capture is on |
| Left temple, right temple, R1 ring | Same gestures, and the source is distinguishable on presses and swipes | The same actions. The ring is optional, and the core path has to work from a temple too |
| Double press on the root page | The system close dialog. Store review requires this | Left as close. It is not a session command |
| Long press that reaches the app | Only when the app’s own layer owns it. Tap-then-long-press belongs to the system menu | Starts listening, as a shortcut. Listening is also a row, so the shortcut can be missing |
| Taken off, battery, charging | Status events from the glasses | If the glasses come off, the live lines pause. The server keeps watching |
| Brightness of a text container | Levels 0–4, dim to bright | The price stays bright. A stale reason goes dim |
| IMU | Three floats. The units are still unpublished | Not a control. A nod does not send |
| Phone location, phone camera, album | Available with permissions | Unused. This session does not need them |

There is no speaker, no haptics, and no way to push the card forward after the person has left the app. Every press has to change a line they can see.

## The screen

Five containers. The list is the one that listens for swipes and presses.

1. Title text. Market and which book it is.
2. Price text. Updated in place.
3. Reason text. The agent’s last two lines, updated in place.
4. One sparkline image.
5. The action list.

Quiet, which is what a meeting looks like:

```
ETH perp                 HL long
3,482
Session +1.4%
No action

> What changed
  Why it is quiet
  Listen
```

The sparkline sits with the price. “No action” means the server looked and the rule is false. Swipe to a row, press it. “What changed” and “Why it is quiet” fill the reason line. “Listen” turns the mic on.

When the rule fires, the list becomes the decision. The position stays.

```
ETH perp              mark +30 bp
3,541
Mark is 30 bp over the oracle.
The hedge is still off.

> Send 500 paper
  Leave it
  Half
  Why
  Listen
```

Press on “Send 500 paper” is the order. It is paper. Press on “Leave it” drops the question and the quiet list returns. Press on “Half” rewrites the send row to 250 and does not submit. That rewrite rebuilds the list once. Price ticks do not. Press on “Why” refreshes the reason line without rebuilding.

After the send:

```
ETH perp                 HL long
3,541
Sent. Paper margin +250.
HL long unchanged.

> What changed
  Listen
```

The numbers are an example. ETH on Hyperliquid is the position. The send row is the exchange action from the track brief, move an amount from spot to margin, with the size they set before they stood up.

### The menu

Tap, then hold, opens the system menu. Our items sit in the middle:

```
Display off          (system)
Brightness           (system)
Refresh
Size 250
Size 500
Hold 5 minutes
Pause watch
Close Session        (system)
```

These are the controls that are not the decision in front of them. Refresh pulls a new reading. The two sizes rewrite the draft. “Hold 5 minutes” tells the reader to stay quiet even if the rule is still true. “Pause watch” stops the live updates until they press again. Close stays the system row. The menu does not contain Send or Leave it, because those rows are already on the card.

Choosing an item closes the menu and changes a line on the card, so the press is visible. Opening the menu is an overlay. It is not the person leaving the session, so the watcher keeps its last reading underneath.

### Listening

“Listen,” from the list or from a long press that reaches the app, calls `audioControl` on the glasses mic. The reason line becomes the feedback, since nothing can beep:

```
Listening ━━──
```

A phrase comes back as text and does the same job as a row. “Half” and “two fifty” rewrite the send row. “Why” and “what changed” fill the reason. “Leave it” drops the question. “Yes” moves the highlight onto the send row and still does not submit. The next press on that row submits. Capture turns off when the phrase arrives, or when they press Listen again.

In a meeting, the phone mic is the worse source. The glasses mic is the one that is already aimed at the wearer. A `speakerRole` label can hint that a voice was someone else. The docs call that label an algorithm result, not an identity, so a hint can ignore a phrase and the send row cannot depend on it.

## Conversation

Speech, the list, and the menu are three ways into the same small set of actions. The agent does the work behind whichever one they used.

Speech becomes text on our server. The glasses have a microphone and no speaker, so the agent answers on the card, in two lines, and the question underneath stays put. Older turns stay on the server. If they want the thread, it is in Telegram, not stacked on the lens.

A turn is one phrase in and a rewritten card out.

| They say | The agent does | The card shows |
| --- | --- | --- |
| Why | Reads the latest watch and answers in two lines | “Mark is 30 bp over the oracle. The hedge is still off.” The question stays. |
| Two fifty | Rewrites the size | “Move 250 paper.” Still unsent. |
| Half | Halves whatever the draft says | The new size, still unsent. |
| Only if it holds | Keeps the draft and tightens the rule | “I’ll ask again only if the mark is still ahead in five minutes.” |
| Leave it | Drops this question | The quiet card. The server remembers they declined. |
| What changed | Compares this reading with the last one they saw | “Up 2.1% since you left the desk. No other position moved.” |

If a phrase is ambiguous, the agent asks one question and waits. “250, or leave it at 500?” It does not guess a send.

If they ask for something the session cannot do, the agent says so in one line and leaves the card as it was. “I can change this draft or explain it.” A price target, a new market, or a request to move real funds is outside this session.

The list is the set of things they can do without speaking. The reason line is where the agent answers. They can move through the rows, ask for the reason, change the size, and still be looking at the same position.

Someone who does not want to talk uses the list. Someone whose hands are full says the phrase. The menu is how they change the size or hold the question without scrolling to it. The press on the send row is how money moves.

## Agents

The people never pick an agent. They talk to the card. Behind it, three jobs run on our server. Splitting them keeps a curious answer from becoming an order.

**Watcher.** Polls the Hyperliquid position and mark against the oracle, and polls the exchange session: result since the session opened, and whether the spot and margin balances match the rule. It stores a short history so “what changed” has something to compare. It does not write orders and it does not speak.

**Reader.** Turns the watcher’s latest reading into the card. On a quiet reading it produces “No action” plus the session result. When the person’s rule is true it produces one recommended action, already filled in, and a two-line reason. The reason is what “why” returns. The reader can use a model. The model sees the reading, the rule, and the last few phrases. It does not see API keys, and it does not get a tool that can place an order.

**Clerk.** Hears the phrase, changes the draft, and refuses to send until a tap arrives. “Yes” spoken aloud updates the highlight or the draft. It does not submit. Only the tap calls the exchange path, and that path is paper or testnet. The clerk repeats the exact action in the line that appears after the tap, so the person can see what was sent.

A fourth, optional path posts the same sentence to a private Telegram chat: the question when it appears, and the result after the tap. Telegram is a copy of the card for when the glasses are in the case. It is not where the order is confirmed.

## What the person sets before they stand up

The session starts with a setup small enough to finish at a desk. This can be a page on the phone. The glasses do not have to host the form.

- The position to watch. One Hyperliquid market.
- The exchange account to act on. One of Binance, OKX, or Bybit, on a paper or testnet book.
- The action the card is allowed to propose. The first one is “move this amount from spot to margin.”
- The line that makes the question appear. For example, “ask me when the mark is 30 bp or more ahead of the oracle.”
- The size. 500 is the draft until they say otherwise.

That setup is the difference between a useful interruption and a guess. The agent has authority to explain and to edit inside those bounds. It does not invent a new trade.

## Who it feels right for

**The trader** writes a tight rule, because they know the book. Mark against the oracle is a reason they already respect. They leave the session open on the walk, the coffee, the call. They expect the question. The conversation matters to them when the size they wrote at the desk is no longer the size they want. “Half” is the feature. They will stop trusting it if the agent ever sends on a phrase, or if “why” is a paragraph.

**The professional** mostly sees the quiet card. Session result, sparkline, no action. That is the product for them during a meeting. The question should be rare, and it should be a question they remember writing. The conversation they will actually have is “what changed” and “leave it.” A card that wants a strategy discussion will send them to their phone, which means the glasses failed.

Both of them need the action to be reversible and paper in the demo, and small and pre-agreed if this ever touches a real account. A temple tap is a good confirm for a decision they already made. It is a bad place to discover a new one.

## Where it sits in the hackathon

This is one flow, so it can be entered in two tracks.

Crypto & DeFi is the read: an open Hyperliquid position, and the mark against the oracle. The track’s own examples are a balance, live odds, or an open position, then a testnet or paper order confirmed with one tap.

Exchanges & Stocks is the write: session result and the open hedge while the app is open, then the yes or no. “Move 500 from spot to margin” is the example already printed on that track.

The agent and the speech sit on top of those two. They make the card interactive. They do not create a third track. A model call is allowed. Entering AI Assistants & Work would mean the core of the demo is Claude, ChatGPT, OpenRouter, Notion, or Google Workspace. That is a different product. This one is the session.

Telegram can carry the same sentence. Best Telegram is a separate prize. It does not use up a track slot. A project can still win only one cash prize, so Telegram is there because the professional and the trader already live in it, not because the prizes stack.

The demo holds no user funds and gives no advice. The copy on the card says paper. The order path is testnet or a paper book. Live public prices are fine.

AIMM and Aven are prior work and stay prior work. What this idea takes from them is a shape: a watcher that knows when a market and a model, or a mark and an oracle, disagree, and a person who only has to allow the next step. The new work is the session on the glasses.

## On the glasses, and on the server

The glasses show the current card. Swipes and presses go to the action list. The menu holds the session shortcuts. The mic opens when they ask to listen. They are in front only while this session is the open app. They cannot raise the card after the person has left it. That matches both users. They opened a session on purpose. They did not ask to be grabbed.

The server runs the watcher on a timer whether or not the glasses are awake. When the person comes back to the app, the card they see is the latest one the reader prepared, not a blank screen that starts loading. Phrases are transcribed on the server. Keys stay on the server.

The sparkline is the one image. It is there so the price is believable. It is not a chart to trade from. Text is how the card stays calm between readings. Rebuilding the whole page flickers, so price, reason, and draft should change as text updates.

## What this version keeps out

A second market. An order book. A fee chart. A wallet connect. A transcript on the lens. A general assistant. A rule the agent invents by itself. A send that happens because a sentence sounded like yes. A double-press used as a command, because that gesture closes the app. A nod used as a confirm, because the motion units are unpublished. A background popup when they have moved on to another app.

Those are the things that would make it feel like a terminal. The people described above already have a terminal. They opened the glasses to avoid it.

## How it could grow, later

Each of these keeps the same card. None of them is part of the version above.

- The top line can be a Polymarket position instead of a perp, with the question still a paper stake they confirm.
- The top line can be a Gram or Trust balance, with the question still one pre-agreed move.
- The reader can prepare two allowed actions, and “the other one” switches the draft. Still one tap.
- Telegram can be where they write the rule in the morning. “Watch the ETH long. Ask me at 30 bp. Start at 500.” The clerk parses that into the setup. The confirm remains on the glasses during the day.

## Open choices

- Working name. “Session” is only a way to talk about the card.
- Which exchange is the paper path on day one: Bybit, Binance, or OKX.
- Whether the first rule is mark against the oracle, or a simpler move such as “ask me if the session is down 2%.”
- How free the phrases are. A short list the agent understands reliably is the right first conversation. A looser model can sit behind that list once the tap is impossible to trip by accident.
- Whether the hackathon demo includes the Telegram copy, or only the card and the voice.
