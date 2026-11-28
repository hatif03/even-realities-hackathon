// `npm run check` (Node 24 runs this file directly): every layout against the SDK's own validator and
// the firmware limits, input routing, text fitting and audio framing. No simulator needed.
import assert from 'node:assert/strict'
import { OsEventTypeList as E, validateEvenHubPageContainer, type EvenHubEvent } from '@evenrealities/even_hub_sdk'
import type { CardView } from '../../shared/protocol.ts'
import { FRAME } from '../../shared/protocol.ts'
import { ambientPage, answerPage, artKey, cardPage, panelPage, isStrip, stripGeometry, deskPage, noticePage, pairPage, shapeOf, toContainer, undoPage, type ImagePart, type Page } from './layouts.ts'
import { dotLayout, hasGlyph } from '../../shared/dotfont.ts'
import { capBytes, fit, lines, LINE, PAD } from './fit.ts'
import { route } from './input.ts'
import { frame, levelGlyph, ring } from './audio.ts'

// ── Layouts ──────────────────────────────────────────────────────────────────────
const long = 'Send Sam Okafor the portfolio support one-pager and the seed deck before Friday, with the data room link and a note about the pilot'
const card: CardView = {
  type: 'card', kind: 'promise', id: 'c1', version: 1, head: 'YOU SAID · 8s ago', action: long,
  detail: 'Telegram → Sam Okafor\n+ One-pager.pdf (Drive)', actions: [{ id: 'send', label: 'Send' }, { id: 'edit', label: 'Edit by voice' }, { id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }],
  flags: ['newRecipient'], position: { i: 1, n: 2 },
}
const pages: Page[] = [
  pairPage('482913', 'kept.example.com'),
  ambientPage({ type: 'ambient', mode: 'ears', context: 'Coffee with Sam Okafor and Priya from Acme Ventures', waiting: 2, jobs: 1, quiet: true }, '▂▅▃', null),
  ambientPage({ type: 'ambient', mode: 'mark', context: 'Between', waiting: 0, jobs: 0, quiet: true }, '▁▁▁', 'Listening ━━──'),
  ambientPage({ type: 'ambient', mode: 'ears', context: 'Between', waiting: 2, jobs: 1, next: { at: '10:00', title: 'Coffee with Sam Okafor and Priya from Acme Ventures' } }, '▂▅▃', null, new Date(2026, 10, 25, 9, 42)),
  ambientPage({ type: 'ambient', mode: 'paused', context: 'Between', waiting: 0, jobs: 0 }, '', 'Listening ━━──', new Date(2026, 10, 25, 23, 59)),
  noticePage({ type: 'notice', text: '! Offline · retrying' }, 'paused'),
  noticePage({ type: 'notice', text: '√ Sent · 10:04', hero: 'SENT' }, 'ears'),
  cardPage(card, 'ears', null),
  cardPage({ ...card, say: "Noon's taken. 3:40?", flags: [] }, 'ears', 'Listening ━━──'),
  cardPage({ ...card, kind: 'schedule', head: 'THEY ASKED · Thu 12:00?', action: 'Taken: Design review 11:30-13:00', say: "Noon's taken. 1:20?", strip: { day: 'Thu', from: '09:00', to: '18:00', busy: [['11:30', '13:00']], asked: ['12:00', '12:30'], offer: ['13:20', '13:50'] }, actions: [{ id: 'send', label: 'Invite 13:20' }, { id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }], flags: [] }, 'ears', null),
  answerPage({ type: 'answer', id: 'a1', question: 'What did Sam say about the round, and when does it close?', answer: 'Sam is raising a $4M seed, closing mid-December, and wants a lead investor confirmed by 5 December at the latest.', source: 'Sam · Telegram · 21 Nov', actions: [{ id: 'done', label: 'Done' }] }, 'ears'),
  answerPage({ type: 'answer', id: 'a2', question: 'When is my design review?', answer: 'Thinking…', source: 'When is my design review?', actions: [{ id: 'cancel', label: 'Cancel' }] }, 'ears'),
  panelPage({ type: 'panel', id: 'b1', head: 'NEXT · 10:00 Coffee with Sam Okafor (Acme) · in 12 min', left: ['Sam Okafor · CEO, Acme', 'Acme · 45 people · Seed', 'Raising $4M, closes mid-Dec', 'Last: Telegram · 21 Nov'], right: ['You owe: one-pager + pilot plan', 'They owe: data room by Friday', 'Intro Sam to Priya (offered)', 'Notion: Acme pilot notes'], foot: 'Calendar · Telegram · Notion · Crustdata', actions: [{ id: 'done', label: 'Got it' }, { id: 'more', label: 'Last 3 messages' }] }, 'ears'),
  panelPage({ type: 'panel', id: 's1', head: 'STATUS · Projects · 7 items', left: ['2 BLOCKED', '2 IN PROGRESS', '2 DONE', '1 NOT STARTED'], right: ['! Consent review · Dana', '! Ring QA on G2 · Sam', 'Next due: Investor update', 'Tue · You'], foot: 'Notion · Projects · updated 09:40', actions: [{ id: 'done', label: 'Done' }] }, 'ears'),
  undoPage({ type: 'undo', cardId: 'c1', head: 'Telegram → Sam', label: 'Sending to Sam', ms: 5000 }, 2500, 'ears'),
  deskPage({ type: 'desk', head: 'Coffee w/ Sam · 14 min · 2 done', items: [{ id: 'a', label: '√ One-pager → Sam' }, { id: 'b', label: '· Intro to Priya — held' }] }, 'ears'),
]

for (const page of pages) {
  const c = toContainer(page)
  const res = validateEvenHubPageContainer(c)
  assert.ok(res.valid, `${page.layout}: ${!res.valid && res.message}`)
  assert.ok(c.containerTotalNum >= 1 && c.containerTotalNum <= 12, page.layout)
  assert.ok(c.textObject.length + c.listObject.length <= 8 && c.imageObject.length <= 4, page.layout)
  const captures = [...c.textObject, ...c.listObject].filter((x) => x.isEventCapture === 1)
  assert.equal(captures.length, 1, `${page.layout}: exactly one capture container`)
  for (const p of page.parts) {
    assert.ok(p.name.length <= 16 && p.x + p.w <= 576 && p.y + p.h <= 288, `${page.layout}/${p.name} geometry`)
    if (p.kind === 'text') {
      assert.ok(p.content.length <= 1000, `${p.name} too long`)
      assert.ok(lines(p.content) * LINE <= p.h - 2 * PAD || p.name === 'capture', `${page.layout}/${p.name} overflows: ${JSON.stringify(p.content)}`)
    }
    if (p.kind === 'list') assert.ok(p.items.length <= 20 && p.items.every((i) => new TextEncoder().encode(i).length <= 63), `${p.name} items ≤ 63 bytes`)
    if (p.kind === 'image') {
      assert.ok(p.w >= 20 && p.w <= 288 && p.h >= 20 && p.h <= 144, `${page.layout}/${p.name}: image containers are 20–288 × 20–144`)
      if (!isStrip(p.art)) {
        const dots = p.art.dots
        const art = dotLayout(dots)
        assert.ok(art.cols * p.art.pitch <= p.w && art.rows * p.art.pitch <= p.h, `${page.layout}/${p.name}: dot art overflows`)
        assert.ok([...dots].every(hasGlyph), `${page.layout}/${p.name}: a character has no dot glyph`)
      }
    }
  }
  for (const m of page.menu ?? []) assert.ok(new TextEncoder().encode(m.name).length <= 16, `menu label ${m.name}`)
}
// Firmware-font gaps found 24 Nov: U+2713 ✓, ▓, ░ have no glyph and would vanish on the lens.
for (const page of pages) for (const p of page.parts) assert.ok(!/[✓✔▓░]/.test(JSON.stringify(p)), `${page.layout} uses a glyph the firmware lacks`)

// Meter ticks only change text → same shape → upgrade, not rebuild. A new card version → rebuild.
const glance = (meter: string, minute: number) => ambientPage({ type: 'ambient', mode: 'ears', context: 'Between', waiting: 0, jobs: 0 }, meter, null, new Date(2026, 10, 25, 9, minute))
assert.equal(shapeOf(glance('▁▁▁', 41)), shapeOf(glance('▅▇▃', 42)), 'meter and clock ticks never rebuild')
const clock = (p: Page) => artKey(p.parts.find((x): x is ImagePart => x.kind === 'image')!)
assert.notEqual(clock(glance('▁▁▁', 41)), clock(glance('▁▁▁', 42)), 'a new minute repaints the clock image')
assert.equal(clock(glance('▁▁▁', 41)), clock(glance('▅▇▃', 41)), 'meter ticks do not repaint images')
assert.notEqual(shapeOf(cardPage(card, 'ears', null)), shapeOf(cardPage({ ...card, version: 2 }, 'ears', null)))
assert.equal(shapeOf(cardPage(card, 'ears', null)), shapeOf(cardPage(card, 'ears', 'Listening ━━──')), 'PTT only changes text')

// Strip geometry: 09:00-18:00 over 288 px; ticks every hour; segments in order and in bounds.
{
  const g = stripGeometry({ day: 'Thu', from: '09:00', to: '18:00', busy: [['11:30', '13:00']], asked: ['12:00', '12:30'], offer: ['13:20', '13:50'] }, 288)
  assert.equal(g.ticks.length, 10)
  assert.deepEqual([g.ticks[0], g.ticks.at(-1)], [0, 287])
  assert.ok(g.busy[0][0] < g.asked![0] && g.asked![1] < g.offer![0] && g.offer![1] <= 287)
}

// ── Fitting ──────────────────────────────────────────────────────────────────────
assert.equal(fit('short', 2), 'short')
assert.ok(new TextEncoder().encode(capBytes('√ '.repeat(40))).length <= 63)
assert.equal(capBytes('Send'), 'Send')
const cut = fit(long.repeat(3), 2)
assert.ok(lines(cut) <= 2 && cut.endsWith('…'))

// ── Input routing ────────────────────────────────────────────────────────────────
const ev = (e: Partial<EvenHubEvent>) => route(e as EvenHubEvent)
assert.deepEqual(ev({ sysEvent: {} as never }), { k: 'click', index: 0, source: 0 }, 'tap arrives with eventType undefined')
assert.deepEqual(ev({ listEvent: { currentSelectItemIndex: 2 } as never }), { k: 'click', index: 2, source: 0 })
assert.deepEqual(ev({ listEvent: {} as never }), { k: 'click', index: 0, source: 0 }, 'index 0 is omitted on the wire')
assert.equal(ev({ textEvent: { eventType: E.DOUBLE_CLICK_EVENT } as never })?.k, 'exit')
assert.equal(ev({ sysEvent: { eventType: E.LONG_PRESS_EVENT, eventSource: 2 } as never })?.source, 2, 'ring source kept')
assert.equal(ev({ sysEvent: { eventType: E.LONG_PRESS_RELEASE_EVENT } as never })?.k, 'longEnd')
assert.deepEqual(ev({ textEvent: { eventType: E.SCROLL_BOTTOM_EVENT } as never }), { k: 'scroll', dir: 'down', source: 0 })
assert.deepEqual(ev({ menuItemClickEvent: { itemID: 4 } as never }), { k: 'menu', id: 4, source: 0 })
assert.equal(ev({ audioEvent: { audioPcm: new Uint8Array(4) } as never }), null, 'audio is not a tap')
assert.equal(ev({ sysEvent: { eventType: E.FOREGROUND_ENTER_EVENT } as never }), null, 'menu overlay is not an exit')
assert.equal(ev({ sysEvent: { eventType: E.SYSTEM_EXIT_EVENT } as never })?.k, 'closed')

// ── Audio ────────────────────────────────────────────────────────────────────────
const tone = (amp: number) => {
  const b = new Uint8Array(3200)
  const v = new DataView(b.buffer)
  for (let i = 0; i < 1600; i++) v.setInt16(i * 2, Math.round(amp * Math.sin(i / 3)), true)
  return b
}
assert.equal(levelGlyph(tone(0)), '▁')
assert.equal(levelGlyph(tone(30000)), '▇')
assert.deepEqual([...frame([FRAME.stream, 1, 0], new Uint8Array([9, 9]))], [1, 1, 0, 9, 9])
const r = ring(3)
for (let i = 0; i < 5; i++) r.push(new Uint8Array([i]))
assert.equal(r.size, 3)
assert.deepEqual([...r.drain()], [2, 3, 4], 'keeps the newest 30 s only')
assert.equal(r.size, 0)

console.log(`glasses selfcheck: ok (${pages.length} layouts valid)`)
