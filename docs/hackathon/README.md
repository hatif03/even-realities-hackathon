# Heads Up notes

We're building **Kept**. The strategy is [plans/kept.md](plans/kept.md), and the build spec is [plans/kept-prd.md](plans/kept-prd.md). Earlier plans, merged ideas and the crypto reference projects are in [archive/](../../archive/README.md).

| | File | What it is |
| --- | --- | --- |
| Plan | [plans/kept.md](plans/kept.md) | Why Kept: idea audit, input map, agents, Kept Drive, Gmail vs Telegram, VC case, validation, solo week, pitch, setup checklist |
| Spec | [plans/kept-prd.md](plans/kept-prd.md) | What to build: requirements, screens, events, data, APIs, approval state machine, milestones, acceptance tests |
| Research | [research/hackathon-brief.md](research/hackathon-brief.md) | Dates, prizes, submission rules |
| Research | [research/tracks.md](research/tracks.md) | The four tracks and the listed apps |
| Research | [research/platform.md](research/platform.md) | What an Even Hub plugin can draw and hear |
| Research | [research/catalogue.md](research/catalogue.md) | The store inventory the ideas were checked against |

`garden-main` is the reference codebase for the Kept Drive mount (write journal, conflict copies, bounded reads, change feed). `OpenBot-main` is a read-only reference for approval and routine patterns. None of its code, images or services are used; we build our own backend and errand runner. Both folders are git-ignored, so their links in these docs only resolve locally.
