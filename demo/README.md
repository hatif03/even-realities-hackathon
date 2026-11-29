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
