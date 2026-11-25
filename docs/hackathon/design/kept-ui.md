# Kept UI: a Nothing-inspired system for a 576×288 green lens

The design rules for every Kept surface: the G2 lens, the phone companion page, and the pairing page. They're implemented in [layouts.ts](../../../kept/glasses/src/layouts.ts) (lens), [dotfont.ts](../../../kept/shared/dotfont.ts) (the dot face), [companion.css](../../../kept/glasses/src/companion.css) and [pair.html](../../../kept/server/web/pair.html). The glasses self-check enforces the hard limits (`npm run check` in `kept/glasses`). All screenshots below are real captures from Even Hub simulator 0.9.5.

## 1. Why Nothing, and what that means on G2

Nothing OS takes a few strong ideas and makes them carry a lot:

- **Dot-matrix type** as identity.
- **Monochrome** with one accent.
- **Glanceable widgets** that make "the interface work harder so you don't have to".

That fits a monochrome HUD better than any phone UI does. The lens also imposes hard limits, so the translation is specific:

| Nothing idea | What G2 allows | Kept's rule |
| --- | --- | --- |
| Ndot dot-matrix display type | One firmware text face, one size, no font control | **Dot art in image containers** for display moments (clock, pairing code, "SENT"). Readable content stays in firmware text |
| Black, white, red accent | 16 levels of green; text brightness 0–4; black = off | **Brightness is the type scale.** "Accent" = full brightness (4); everything else steps down |
| Widgets that answer a glance | 4 images + 8 text/list per page; one input target | **One screen = one question answered.** Never a dashboard |
| Grid and negative space | 576×288; nothing drawn = transparent | **The lower half stays empty** unless a card needs it. Faces stay visible |
| Uppercase mono captions | No letter-spacing, no small caps | **Kept's labels are UPPERCASE** ("YOU SAID", "NEXT", "ALL KEPT"). **Content keeps its case** ("Send Sam the one-pager") |

## 2. Tokens

| Token | Value | Use |
| --- | --- | --- |
| `TONE.faint` | textColor 1 | Status rail, the always-on line |
| `TONE.quiet` | 2 | Headers, labels, timestamps |
| `TONE.body` | 3 | Detail lines, "NEXT …" |
| `TONE.loud` | 4 | The one thing to read: the action, "Say:" lines, counts, warnings |
| Grid | 8 px margin · status rail 0–36 · content 40–160 · action rail 160–288 | Every screen |
| Line | 27 px (firmware) | 1-line box 36 px, 2-line box 62 px |
| List row | ~40 px (measured) | 3 actions visible; the 4th is reached by scrolling, so put the most important first |
| Dot art | pitch 6 (code) / 8 (clock, hero); dot radius 0.32 × pitch | Lit dots only; black = off |
| Dot progress | `●●●●●●○○○○` | Time running out (undo window) |

**Glyphs.** These were verified against the firmware font table:
- **Render:** `● ○ ━ ─ ▁▂▃▄▅▆▇█ ▒ ▶ ▲ ▼ ◀ → · … √ ■ □ ★ ‖ ×` plus ASCII.
- **Missing (silently dropped):** `✓ ✔ ▓ ░ ☐ ☑ ♦ ↵ ⏸ ✕`. "Done" is `√`.
- **No emoji.**

**The dot face.** Kept's own 5×7 matrix covers 0–9, A–Z and `: . · - / ! ? + % ' √`. Punctuation is proportional. The zero is plain, because display text never mixes 0 and O. It isn't Nothing's proprietary Ndot; it's drawn from scratch in the same spirit.

## 3. Screens

### Glance: between conversations
![Glance](img/lens-glance.png)

The dot clock, what's next, and whether anything is waiting. **"ALL KEPT"** is the empty state: no promise is outstanding. The status rail carries the mode (`● EARS ON`, `○ MARK ONLY`, `‖ PAUSED`) and the live mic meter on the right. Answers: *am I fine, and what's next?*

### Quiet: in a conversation
One faint line (`● Kept · Coffee w/ Sam · 2 waiting   ▂▅▃`). Nothing else is drawn, so the lens stays out of the way of the person you're talking to. The Desk switches between Glance and Quiet automatically (`quiet` on the ambient view).

### Card: a decision
![Card](img/lens-card.png)

- **Header** (quiet): what happened and when. A risk flag replaces it at full brightness (`! NEW RECIPIENT · …`).
- **Action** (loud, ≤ 2 lines): the verb and the object.
- **Detail** (body, ≤ 2 lines): the channel → the recipient, and the attachment. For scheduling, the `Say: "…"` line is loud: it's what the wearer says next.
- **Action rail:** a native list. Send first, then Edit by voice, Later, Drop.

### Undo: the five seconds after Send
![Undo](img/lens-undo.png)

The dots drain locally (no network per tick); a tap undoes. Anything that sends ends here, and nothing goes out without it.

### Sent: the moment it's done
![Sent](img/lens-sent.png)

A dot-matrix hero for 1.5 s, then back to Glance. Only completions get a hero; errors stay as one quiet line (`! Couldn't send · tap Send to retry`).

### Pair: first run
![Pair](img/lens-pair.png)

The code is dot-matrix, so it's readable at a glance and easy to type.

### Notice
A one-line status for system states: `! Offline · retrying`, `! Transcription down · Mark only`. The lens is never blank.

## 4. Motion and timing

- **Two update paths.** Text changes upgrade in place (≤ 4 Hz per container, no flicker). A new screen is a rebuild, and the rebuild's single flicker is the arrival cue; G2 has no sound or haptics.
- **Images repaint only when their art changes.** The clock repaints once a minute; meter ticks never touch an image.
- **Animated text:** the "Listening ━━──" sweep (2 Hz) and the undo dots (2 Hz).

## 5. Phone companion and web pages

![Companion](img/companion.png)

On the phone, the same system gets its full palette:
- black background with a faint 14 px dot grid;
- a dot-matrix **KEPT** mark;
- uppercase mono labels and white sans body text;
- **one red accent (#D71921), only for "LIVE"**.

The companion shows a **live mirror of the lens** at the exact geometry (container-query units scale the 27 px line), plus Mode and Status. The pairing page follows the same rules.

## 6. Copy

- Labels: UPPERCASE nouns ("NEXT", "WAITING", "YOU SAID").
- Actions: verbs, at most 24 characters ("Send", "Edit by voice", "Allow once").
- Errors start with `!` and say what to do (`tap Send to retry`, `reconnect at …/pair`).
- Confirmations start with `√`.
- Never a paragraph on the lens. Long answers paginate (`1/2`).

## 7. Checks that enforce this

`kept/glasses` `npm run check` validates every screen with:
- the SDK's own page validator;
- container and capture counts;
- text fit at 27 px lines;
- list items at most 63 bytes;
- image containers within 20–288 × 20–144, with the dot art fitting inside and every character having a dot glyph;
- no missing firmware glyphs;
- the clock repainting each minute while meter ticks never rebuild the page.
