// Screens as data (PRD §5.3; design: docs/hackathon/design/kept-ui.md). The renderer diffs two pages:
// same shape → text upgrades / image repaints, new shape → rebuildPageContainer. No bridge, no DOM here.
import { ImageContainerProperty, ListContainerProperty, ListItemContainerProperty, MenuContainerProperty, MenuItemProperty, TextContainerProperty } from '@evenrealities/even_hub_sdk'
import type { AmbientView, AnswerView, CardView, DeskView, Mode, NoticeView, PanelView, UndoView } from '../../shared/protocol.ts'
import { MENU } from '../../shared/protocol.ts'
import { capBytes, fit, fitOne, width, H, INNER, PAD, W } from './fit.ts'

// ── Tokens ─────────────────────────────────────────────────────────────────────
// Text has one firmware face and one size, so hierarchy is brightness (textColor 0–4).
export const TONE = { faint: 1, quiet: 2, body: 3, loud: 4 } as const
// Grid: 8 px margin; status rail 0–36; content 40–160; action rail 160–288.
// Casing: Kept's own labels are UPPERCASE ("YOU SAID", "NEXT", "ALL KEPT"); content keeps its case.
export const M = 8
export const RAIL = 36

// Dot-matrix art drawn into an image container (≤ 288×144, 4-bit). `pitch` = px per dot.
export type Strip = NonNullable<CardView['strip']>
export type DotArt = { dots: string; pitch: number; tone?: number; align?: 'left' | 'center' }
export type StripArt = { strip: Strip }
export type Art = DotArt | StripArt
export const isStrip = (a: Art): a is StripArt => 'strip' in a

// Free/busy strip geometry (px), shared by the lens image and the phone mirror.
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
export function stripGeometry(s: Strip, w: number) {
  const from = minutes(s.from)
  const span = Math.max(1, minutes(s.to) - from)
  const x = (hhmm: string) => Math.round(((minutes(hhmm) - from) / span) * (w - 1))
  const seg = (r: [string, string]) => [x(r[0]), Math.max(x(r[0]) + 2, x(r[1]))] as [number, number]
  const ticks: number[] = []
  for (let h = Math.ceil(from / 60) * 60; h <= from + span; h += 60) ticks.push(Math.round(((h - from) / span) * (w - 1)))
  return { busy: s.busy.map(seg), asked: s.asked && seg(s.asked), offer: s.offer && seg(s.offer), ticks }
}

export type TextPart = { kind: 'text'; id: number; name: string; x: number; y: number; w: number; h: number; z: number; color?: number; capture?: boolean; content: string }
export type ListPart = { kind: 'list'; id: number; name: string; x: number; y: number; w: number; h: number; z: number; items: string[] }
export type ImagePart = { kind: 'image'; id: number; name: string; x: number; y: number; w: number; h: number; z: number; art: Art }
export type Part = TextPart | ListPart | ImagePart
export type Page = { layout: string; parts: Part[]; menu?: { id: number; name: string }[] }

export { MENU }

const MODE_DOT: Record<Mode, string> = { ears: '●', mark: '○', paused: '‖' }
const MODE_NAME: Record<Mode, string> = { ears: 'EARS ON', mark: 'MARK ONLY', paused: 'PAUSED' }
// Nothing-style dot progress: lit dots drain as time runs out.
export const dotBar = (lit: number, total = 10) => '●'.repeat(lit) + '○'.repeat(total - lit)

function menu(mode: Mode) {
  return [
    { id: MENU.wrap, name: 'Wrap up' },
    { id: MENU.ask, name: 'Ask' },
    { id: MENU.brief, name: 'Brief' },
    { id: MENU.status, name: 'Status' },
    { id: MENU.inbox, name: 'Inbox' },
    { id: MENU.desk, name: 'Desk' },
    { id: MENU.mode, name: mode === 'mark' ? 'Ears on' : 'Mark only' },
    { id: MENU.pause, name: mode === 'paused' ? 'Resume' : 'Pause 10 min' },
  ]
}

// ── Primitives ─────────────────────────────────────────────────────────────────
const text = (id: number, name: string, y: number, h: number, z: number, content: string, color?: number, x = 0, w = W): TextPart =>
  ({ kind: 'text', id, name, x, y, w, h, z, color, content })
const capture = (id: number): TextPart => ({ ...text(id, 'capture', 0, H, 1, ' '), capture: true })
const image = (id: number, name: string, x: number, y: number, w: number, h: number, z: number, art: Art): ImagePart =>
  ({ kind: 'image', id, name, x, y, w, h, z, art })
const actions = (y: number, items: string[]): ListPart =>
  ({ kind: 'list', id: 4, name: 'actions', x: 0, y, w: W, h: H - y, z: 1, items: items.map((i) => capBytes(fitOne(i, INNER - 24))) })

// The status rail: what Kept is doing, and the live mic meter on the right.
function rail(id: number, left: string, meter: string, z: number): TextPart {
  const right = meter ? `   ${meter}` : ''
  return text(id, 'status', 0, RAIL, z, fitOne(left, INNER - width(right)) + right, TONE.faint)
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

// ── Screens ────────────────────────────────────────────────────────────────────
export function pairPage(code: string, host: string): Page {
  return {
    layout: 'pair',
    parts: [
      capture(1),
      text(2, 'status', 0, RAIL, 2, 'KEPT · PAIR THESE GLASSES', TONE.quiet),
      image(3, 'code', M, 48, 288, 48, 4, { dots: `${code.slice(0, 3)} ${code.slice(3)}`, pitch: 6 }),
      text(4, 'hint', 112, 98, 3, `Open ${host}/pair\nand type this code.\nTap for a new one · double-tap to exit`, TONE.body),
    ],
  }
}

// Between conversations: the Glance. A dot clock, what's next, and whether anything is waiting.
function glancePage(v: AmbientView, meter: string, listening: string | null, now: Date): Page {
  const counts = [v.waiting ? `${v.waiting} WAITING` : '', v.jobs ? `${v.jobs} JOB${v.jobs > 1 ? 'S' : ''} RUNNING` : ''].filter(Boolean)
  const next = v.next ? `NEXT ${v.next.at}\n${v.next.title}` : 'NOTHING NEXT'
  return {
    layout: 'glance',
    parts: [
      capture(1),
      rail(2, listening ?? `${MODE_DOT[v.mode]} KEPT · ${MODE_NAME[v.mode]}`, meter, 2),
      text(3, 'next', 48, 72, 3, fit(next, 2, 256), v.next ? TONE.body : TONE.quiet, 312, 264),
      text(4, 'counts', 128, RAIL, 4, counts.length ? counts.join(' · ') : 'ALL KEPT', counts.length ? TONE.loud : TONE.quiet),
      image(5, 'clock', M, 44, 288, 72, 5, { dots: hhmm(now), pitch: 8 }),
    ],
    menu: menu(v.mode),
  }
}

// In a conversation: one dim line; the rest of the lens stays clear for faces.
function quietPage(v: AmbientView, meter: string, listening: string | null): Page {
  const extras = [v.waiting ? `${v.waiting} waiting` : '', v.jobs ? `${v.jobs} job${v.jobs > 1 ? 's' : ''}` : ''].filter(Boolean)
  return {
    layout: 'quiet',
    parts: [rail(1, listening ?? [`${MODE_DOT[v.mode]} Kept`, v.context, ...extras].join(' · '), meter, 2), capture(2)],
    menu: menu(v.mode),
  }
}

export function ambientPage(v: AmbientView, meter: string, listening: string | null, now = new Date()): Page {
  return v.quiet ? quietPage(v, meter, listening) : glancePage(v, meter, listening, now)
}

// A one-line notice ("! Offline · retrying"), or a dot-matrix moment ("SENT").
export function noticePage(v: NoticeView, mode: Mode): Page {
  if (!v.hero) return { layout: 'notice', parts: [rail(1, v.text, '', 2), capture(2)], menu: menu(mode) }
  return {
    layout: 'notice-hero',
    parts: [
      capture(1),
      image(2, 'hero', (W - 288) / 2, 64, 288, 72, 3, { dots: v.hero, pitch: 8, align: 'center' }),
      text(3, 'line', 148, RAIL, 2, fitOne(v.text), TONE.quiet, (W - 288) / 2 + M, 288),
    ],
    menu: menu(mode),
  }
}

const FLAG_LABEL = { newRecipient: 'NEW RECIPIENT', externalShare: 'EXTERNAL SHARE', forwardsInbound: 'FORWARDS INBOUND', linkOrMoney: 'LINK OR AMOUNT' } as const

// L2 (and L3 without its strip until T-20): header rail, the action, its detail, the action rail.
export function cardPage(v: CardView, mode: Mode, listening: string | null): Page {
  const flag = v.flags.length ? `! ${FLAG_LABEL[v.flags[0]]} · ` : ''
  const pos = v.position && v.position.n > 1 ? ` · ${v.position.i}/${v.position.n}` : ''
  if (v.strip) {
    // L3 schedule: what clashes, the day as a strip (asked = outline, offer = bright), what to say.
    return {
      layout: `card:${v.id}:${v.version}`,
      parts: [
        text(1, 'head', 0, RAIL, 5, listening ?? fitOne(flag + v.head + pos), flag ? TONE.loud : TONE.quiet),
        text(2, 'action', RAIL, RAIL, 4, fitOne(v.action), TONE.body),
        image(5, 'strip', M, 76, 288, 24, 6, { strip: v.strip }),
        text(3, 'say', 100, 58, 3, fit(v.say ? `Say: "${v.say}"` : (v.detail ?? ''), 2), TONE.loud),
        actions(160, v.actions.map((a) => a.label)),
      ],
      menu: menu(mode),
    }
  }
  const detail = v.say ? `Say: "${v.say}"` : (v.detail ?? '')
  return {
    layout: `card:${v.id}:${v.version}`,
    parts: [
      text(1, 'head', 0, RAIL, 4, listening ?? fitOne(flag + v.head + pos), flag ? TONE.loud : TONE.quiet),
      // The action is one short line; the detail gets three (channel → person, then the draft over two).
      text(2, 'action', RAIL, RAIL, 3, fitOne(v.action), TONE.loud),
      text(3, 'detail', 72, 90, 2, fit(detail, 3), v.say ? TONE.loud : TONE.body), // 3 × 27 px + padding
      actions(162, v.actions.map((a) => a.label)),
    ],
    menu: menu(mode),
  }
}

// L4 Ask: the question (quiet), the answer (loud, ≤ 3 lines), where it came from, then Done.
export function answerPage(v: AnswerView, mode: Mode): Page {
  return {
    layout: `answer:${v.id}`,
    parts: [
      text(1, 'head', 0, RAIL, 4, fitOne(`ASK · ${v.question}`), TONE.quiet),
      text(2, 'answer', RAIL, 89, 3, fit(v.answer, 3), TONE.loud),
      text(3, 'source', 125, RAIL, 2, fitOne(v.source), TONE.body),
      actions(162, v.actions.map((a) => a.label)),
    ],
    menu: menu(mode),
  }
}

// Panel (Brief, Status): the densest screen. Two columns of one-line facts, four rows each, under a
// quiet header; the left column is the headline (loud), the right the detail (body); one source line.
const COL = (W - M) / 2
export function panelPage(v: PanelView, mode: Mode): Page {
  const col = (lines: string[]) => lines.slice(0, 4).map((l) => fitOne(l, COL - 2 * PAD)).join('\n')
  return {
    layout: `panel:${v.id}`,
    parts: [
      text(1, 'head', 0, RAIL, 4, fitOne(v.head), TONE.quiet),
      text(2, 'left', RAIL, 116, 3, col(v.left), TONE.loud, 0, COL),
      text(3, 'right', RAIL, 116, 2, col(v.right), TONE.body, COL + M, COL),
      text(5, 'foot', 152, RAIL, 5, fitOne(v.foot), TONE.faint),
      actions(190, v.actions.map((a) => a.label)),
    ],
    menu: menu(mode),
  }
}

// L5: the dots drain locally; the server confirms with the next view.
export function undoPage(v: UndoView, msLeft: number, mode: Mode): Page {
  const lit = Math.max(0, Math.min(10, Math.ceil((msLeft / v.ms) * 10)))
  return {
    layout: `undo:${v.cardId}`,
    parts: [
      text(1, 'head', 0, RAIL, 3, fitOne(v.head), TONE.quiet),
      text(2, 'action', RAIL, 62, 2, `${fitOne(v.label)}\n${dotBar(lit)}`, TONE.loud),
      actions(160, ['Undo']),
    ],
    menu: menu(mode),
  }
}

export function deskPage(v: DeskView, mode: Mode): Page {
  return {
    layout: `desk:${v.items.map((i) => i.id).join(',')}`,
    parts: [text(1, 'head', 0, RAIL, 2, fitOne(v.head), TONE.quiet), { ...actions(RAIL, v.items.map((i) => i.label).slice(0, 20)), z: 1 }],
    menu: menu(mode),
  }
}

// ── SDK payload ────────────────────────────────────────────────────────────────
// Built from the SDK's own classes, as the official templates do. Images are created empty and
// painted after the rebuild (updateImageRawData).
export function toContainer(page: Page) {
  const base = (p: Part) => ({ xPosition: p.x, yPosition: p.y, width: p.w, height: p.h, containerID: p.id, containerName: p.name, zOrderIndex: p.z })
  const textObject: TextContainerProperty[] = []
  const listObject: ListContainerProperty[] = []
  const imageObject: ImageContainerProperty[] = []
  for (const p of page.parts) {
    if (p.kind === 'text') textObject.push(new TextContainerProperty({ ...base(p), content: p.content, isEventCapture: p.capture ? 1 : 0, paddingLength: PAD, borderWidth: 0, ...(p.color === undefined ? {} : { textColor: p.color }) }))
    else if (p.kind === 'list') listObject.push(new ListContainerProperty({ ...base(p), isEventCapture: 1, paddingLength: PAD, borderWidth: 0, itemContainer: new ListItemContainerProperty({ itemCount: p.items.length, itemName: p.items, isItemSelectBorderEn: 1 }) }))
    else imageObject.push(new ImageContainerProperty(base(p)))
  }
  const menuObject = page.menu && new MenuContainerProperty({ menuItems: page.menu.map((m) => new MenuItemProperty({ itemID: m.id, itemName: m.name })) })
  return { containerTotalNum: page.parts.length, textObject, listObject, imageObject, ...(menuObject ? { menuObject } : {}) }
}

export const artKey = (p: ImagePart) => JSON.stringify(p.art)

// Same shape = same containers; only text content/brightness or image art differs.
export const shapeOf = (page: Page) =>
  JSON.stringify([page.layout, page.menu, page.parts.map((p) => (p.kind === 'text' ? { ...p, content: '', color: 0 } : p.kind === 'image' ? { ...p, art: null } : p))])
