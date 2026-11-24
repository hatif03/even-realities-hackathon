// Screens as data (PRD §5.3). The renderer diffs two pages: same shape → textContainerUpgrade,
// different shape → rebuildPageContainer. Nothing here touches the bridge or the DOM.
import { ImageContainerProperty, ListContainerProperty, ListItemContainerProperty, MenuContainerProperty, MenuItemProperty, TextContainerProperty } from '@evenrealities/even_hub_sdk'
import type { AmbientView, CardView, DeskView, Mode, UndoView } from '../../shared/protocol.ts'
import { capBytes, fit, fitOne, width, H, INNER, PAD, W } from './fit.ts'

export type TextPart = { kind: 'text'; id: number; name: string; x: number; y: number; w: number; h: number; z: number; color?: number; capture?: boolean; content: string }
export type ListPart = { kind: 'list'; id: number; name: string; x: number; y: number; w: number; h: number; z: number; items: string[] }
export type ImagePart = { kind: 'image'; id: number; name: string; x: number; y: number; w: number; h: number; z: number }
export type Part = TextPart | ListPart | ImagePart
export type Page = { layout: string; parts: Part[]; menu?: { id: number; name: string }[] }

export const MENU = { wrap: 1, ask: 2, desk: 3, mode: 4, pause: 5 } as const

const DOT: Record<Mode, string> = { ears: '●', mark: '○', paused: '‖' }
const BAR = (done: number, total = 10) => '━'.repeat(done) + '─'.repeat(total - done)

function menu(mode: Mode) {
  return [
    { id: MENU.wrap, name: 'Wrap up' },
    { id: MENU.ask, name: 'Ask' },
    { id: MENU.desk, name: 'Desk' },
    { id: MENU.mode, name: mode === 'mark' ? 'Ears on' : 'Mark only' },
    { id: MENU.pause, name: mode === 'paused' ? 'Resume' : 'Pause 10 min' },
  ]
}

const text = (id: number, name: string, y: number, h: number, z: number, content: string, color?: number): TextPart =>
  ({ kind: 'text', id, name, x: 0, y, w: W, h, z, color, content })
const actions = (y: number, items: string[]): ListPart =>
  ({ kind: 'list', id: 4, name: 'actions', x: 0, y, w: W, h: H - y, z: 1, items: items.map((i) => capBytes(fitOne(i, INNER - 24))) })

export function pairPage(code: string, host: string): Page {
  const pretty = `${code.slice(0, 3)} ${code.slice(3)}`
  return {
    layout: 'pair',
    parts: [{ ...text(1, 'pair', 0, H, 1, `Kept\n\nPair at ${host}/pair\nCode  ${pretty}\n\nTap for a new code · double-tap to exit`, 4), capture: true }],
  }
}

// L1: one dim line, the rest of the lens empty. `meter` is three level glyphs; `listening` replaces the context.
export function ambientPage(v: AmbientView, meter: string, listening: string | null): Page {
  const extras = [v.waiting ? `${v.waiting} waiting` : '', v.errands ? `${v.errands} errand${v.errands > 1 ? 's' : ''}` : ''].filter(Boolean)
  const right = `   ${meter}`
  const left = listening ?? [`${DOT[v.mode]} Kept`, v.context, ...extras].join(' · ')
  return {
    layout: 'ambient',
    parts: [
      text(1, 'status', 0, 36, 2, fitOne(left, INNER - width(right)) + right, 1),
      { ...text(2, 'capture', 36, H - 36, 1, ' '), capture: true },
    ],
    menu: menu(v.mode),
  }
}

export function noticePage(message: string, mode: Mode): Page {
  return ambientPage({ type: 'ambient', mode, context: '', waiting: 0, errands: 0 }, '', fitOne(message))
}

const FLAG_LABEL = { newRecipient: 'New recipient', externalShare: 'External share', forwardsInbound: 'Forwards inbound', linkOrMoney: 'Link or amount' } as const

// L2 (and L3 without its strip image until T-20).
export function cardPage(v: CardView, mode: Mode, listening: string | null): Page {
  const flag = v.flags.length ? `! ${FLAG_LABEL[v.flags[0]]} · ` : ''
  const pos = v.position && v.position.n > 1 ? ` · ${v.position.i} of ${v.position.n}` : ''
  const head = listening ?? fitOne(flag + v.head + pos)
  const detail = v.say ? `Say: "${v.say}"` : (v.detail ?? '')
  return {
    layout: `card:${v.id}:${v.version}`,
    parts: [
      text(1, 'head', 0, 36, 4, head, 2),
      text(2, 'action', 36, 62, 3, fit(v.action, 2), 4),
      text(3, 'detail', 98, 62, 2, fit(detail, 2), v.say ? 4 : 3),
      actions(160, v.actions.map((a) => a.label)),
    ],
    menu: menu(mode),
  }
}

// L5: the bar drains locally; the server confirms with the next view.
export function undoPage(v: UndoView, msLeft: number, mode: Mode): Page {
  const done = Math.max(0, Math.min(10, Math.round((msLeft / v.ms) * 10)))
  return {
    layout: `undo:${v.cardId}`,
    parts: [
      text(1, 'head', 0, 36, 3, fitOne(v.head), 2),
      text(2, 'action', 36, 62, 2, fit(`${v.label}  ${BAR(done)}`, 2), 4),
      actions(160, ['Undo']),
    ],
    menu: menu(mode),
  }
}

export function deskPage(v: DeskView, mode: Mode): Page {
  return {
    layout: `desk:${v.items.map((i) => i.id).join(',')}`,
    parts: [text(1, 'head', 0, 36, 2, fitOne(v.head), 2), { ...actions(36, v.items.map((i) => i.label).slice(0, 20)), z: 1 }],
    menu: menu(mode),
  }
}

// SDK payload for create/rebuild, built from the SDK's own classes as the official templates do.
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

// Two pages with the same shape differ only in text content/brightness → upgrade instead of rebuild.
export const shapeOf = (page: Page) =>
  JSON.stringify([page.layout, page.menu, page.parts.map((p) => (p.kind === 'text' ? { ...p, content: '', color: 0 } : p))])
