# Demo video

How `docs/media/kept-demo.mp4` is made. It's recorded from the live stack, not mocked. The lens frames are the Even Hub simulator's real framebuffer, captured while Kept runs against real Google, Telegram, Notion and the model. Only the inputs are staged: speech is injected as text, and one incoming Telegram message is posted to the server.

```sh
# 1. Demo data (kept/server): a fictional Acme pilot in Notion, Gmail and Calendar
npm run notion:seed
npm run demo:seed -- --meeting-in=10

# 2. The server in demo mode (kept/server): sends go to your own Saved Messages; the inbox shows only demo mail
KEPT_DEMO_PEER=me KEPT_INBOX_QUERY="from:acme.example is:unread" npm run dev

# 3. The lens: Vite + the simulator (kept/glasses), paired
npm run dev & npm run simulate

# 4. Record (demo/): each chapter's distinct lens frames + what happened around them → capture/story.json
npm install
npm run record               # all eight chapters (restart the server first: a session won't re-card what it already handled)
npm run record -- ask        # re-take one chapter, keep the rest

# 5. Render (demo/): video.html drawn frame by frame in headless Chromium, piped into ffmpeg
npm run render -- --stills 20,60    # a few frames to check
npm run render                      # out/kept-demo.mp4 (1920×1080, 30 fps)
node banner.ts                      # docs/media/banner.png
```

Waiting is compressed in the edit. Each distinct lens frame is held for its real duration, clamped to 0.3–4.2 s, so a model thinking for eight seconds becomes about four. Animations like the undo bar keep their real pace. Needs ffmpeg on PATH and a Chromium (`KEPT_CHROMIUM`, or Playwright's cache).

## Version 2: real app screens and a voiceover (`docs/media/kept-demo.mp4`)

```sh
npm run demo:seed -- --meeting-in=10                        # in kept/server, with the server in recording mode:
KEPT_DEMO_PEER="Acme pilot" KEPT_INBOX_QUERY="from:acme.example is:unread" npm run dev
# a Chrome signed in to Google, Notion and Telegram Web, with --remote-debugging-port=9333 and its own profile (demo/.chrome)
node --env-file=../kept/.env record2.ts                     # the Acme story: lens frames + app screens → capture2/
node --env-file=../kept/.env prepare-vo.ts                  # vo/raw/* → mastered vo/master/*.wav + word timings
node render2.ts                                             # out/kept-demo.mp4 (+ out/kept-demo-voice-only.mp4)
```

- **Recording mode is locked to the demo world.** Telegram resolves only to the "Acme pilot" chat, and emails go only to the demo meeting's guests.
- **Voice master, per take:**
  1. rumble cut
  2. noise reduction
  3. trim of dead air
  4. de-ess
  5. 3:1 compression
  6. presence EQ
  7. loudness to -16 LUFS, peaks at -1.5 dBTP
- **Captions** use the script's exact words, timed by aligning them to a Deepgram transcript of each take.
- **The music bed** is generated here (four sine-voice chords, cross-faded, low-passed, a little echo), so nothing is licensed. It ducks about 10 dB under the voice through a sidechain compressor. Soft swooshes mark each new section, and a limiter keeps peaks under -1 dBTP.
