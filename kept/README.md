# Kept

Promises, kept before the conversation ends. Kept listens through Even G2 glasses, catches what you promise, prepares the real action from your Telegram, Gmail, Calendar and Drive, and sends it only after you tap the lens or the R1 ring.

Heads Up hackathon (Even Realities × TVM Ventures × Daos Hub): **AI Assistants & Work** + **Messaging & News**. Spec: [../docs/hackathon/plans/kept-prd.md](../docs/hackathon/plans/kept-prd.md).

## Status (26 Nov 2026)

| Works now (verified live) | Next |
| --- | --- |
| Pairing, 30-day dashboard sign-in, live dashboard at `/` | Gmail sending (`gmail.send`) |
| Speech via Deepgram; Mark that; push-to-talk | Clerk: meeting notes + promise ledger in Kept Drive |
| Detector (IFM): promises, requests, schedule requests, intros → cards with drafts | Errand runner on a CreateOS sandbox |
| Approvals: lens or @KeptBot popup → 5 s undo → exactly-once send | Hardware pass on real G2 + R1 |
| **Telegram**: sends as you after approval; names resolve to one chat or no Send | |
| **Scheduler**: real free/busy, clash + next slot, strip, "Say:" line, Invite/Hold | |
| **Ask**: your Telegram + Gmail + Calendar → ≤22-word answer with its source | |
| **Edit by voice**: rewrites a draft; stale approvals refused | |

Design system: [../docs/hackathon/design/kept-ui.md](../docs/hackathon/design/kept-ui.md).

## Layout

```
kept/
  shared/protocol.ts   plugin ⇄ server messages (types + frame tags)
  server/              Node 24 runs the TypeScript directly; one runtime dependency (ws)
  glasses/             Even Hub plugin (Vite + TypeScript, SDK 0.0.16)
```

## Run it

Requirements: Node 24+.

```sh
cp .env.example .env            # set DEBUG_TOKEN to any long random string
cd server  && npm install && npm run dev      # http://localhost:8787
cd glasses && npm install && npm run dev      # http://localhost:5173
cd glasses && npm run simulate                # Even Hub simulator (automation API on :9898)
```

The lens shows a 6-digit code. Open http://localhost:8787/pair and type it. The lens switches to `● Kept · Between` with a live meter.

Without a Deepgram key, transcription is off; inject speech and push views for testing:

```sh
curl -X POST localhost:8787/dev/say  -H "authorization: Bearer $DEBUG_TOKEN" -d '{"text":"I will send you the deck tonight"}'
curl -X POST localhost:8787/dev/view -H "authorization: Bearer $DEBUG_TOKEN" -H 'content-type: application/json' --data-binary @card.json
```

Drive the simulator: `curl -X POST localhost:9898/api/input -H 'content-type: application/json' -d '{"action":"click"}'` (`up`, `down`, `click`, `double_click`, `long_press`, `long_press_release`, `context_menu`), and `GET localhost:9898/api/screenshot/glasses` for the lens.

## Checks

```sh
cd server  && npm run check && npm run typecheck   # pairing, Deepgram folding, HTTP + WebSocket end to end
cd glasses && npm run check && npm run typecheck   # every layout through the SDK validator + firmware font
```

## Privacy

Audio is never stored. The server keeps a 120-second transcript in memory only; Mark-only mode keeps the last 30 s of audio on the phone and sends it only when you tap. Nothing is sent to another person without your tap.

## Prior work and credits

Built during the hackathon (from 23 Nov 2026) except:

- The plugin scaffold follows Even Realities' official [evenhub-templates](https://github.com/even-realities/evenhub-templates) (MIT): event routing rules and project layout.
- Kept Drive's design (write journal, conflict copies, bounded reads) ports ideas from Garden, an earlier project by the same author.
- Approval wording and patterns adapted from CopilotKit's OpenBot (MIT) will be credited in `NOTICES/` when they land. No OpenBot code or images are used.

License: MIT.
