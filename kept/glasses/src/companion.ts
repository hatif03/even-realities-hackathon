// Phone-side page (Even app WebView / simulator): a live, scaled mirror of the lens plus state.
// Layout math reuses the lens geometry; dot art reuses the shared dot font as SVG.
import { dotSvg } from '../../shared/dotfont.ts'
import type { Mode, View } from '../../shared/protocol.ts'
import { H, W } from './fit.ts'
import type { Page, Part } from './layouts.ts'

const $ = (id: string) => document.getElementById(id)
const pct = (v: number, of: number) => `${(v / of) * 100}%`

function partEl(p: Part): HTMLElement {
  const el = document.createElement('div')
  el.className = `part ${p.kind}`
  Object.assign(el.style, { left: pct(p.x, W), top: pct(p.y, H), width: pct(p.w, W), height: pct(p.h, H) })
  if (p.kind === 'text') {
    el.textContent = p.content
    el.dataset.tone = String(p.color ?? 4)
  } else if (p.kind === 'list') {
    for (const item of p.items) el.append(Object.assign(document.createElement('div'), { className: 'item', textContent: item }))
  } else {
    el.innerHTML = dotSvg(p.art.dots, p.art.pitch)
    el.dataset.align = p.art.align ?? 'left'
    el.style.setProperty('--art-h', pct(7 * p.art.pitch, p.h))
  }
  return el
}

const MODE: Record<Mode, string> = { ears: 'Ears on', mark: 'Mark only', paused: 'Paused' }

function status(view: View, paired: boolean, pairing: boolean): string {
  if (pairing) return 'Waiting for the pairing code'
  if (!paired) return 'Not paired'
  switch (view.type) {
    case 'ambient':
      return view.waiting ? `${view.waiting} waiting` : 'All kept'
    case 'card':
      return 'A card needs you'
    case 'undo':
      return 'Sending, undo on the lens'
    case 'desk':
      return 'Desk open'
    case 'notice':
      return view.text
  }
}

export function renderCompanion(page: Page, s: { mode: Mode; view: View; paired: boolean; pairing: { code: string; host: string } | null }) {
  const logo = $('logo')
  if (logo && !logo.firstChild) logo.innerHTML = dotSvg('KEPT', 4)
  $('lens')?.replaceChildren(...page.parts.filter((p) => !(p.kind === 'text' && p.capture)).map(partEl))
  const mode = $('mode')
  if (mode) mode.textContent = MODE[s.mode]
  const st = $('status')
  if (st) st.textContent = status(s.view, s.paired, Boolean(s.pairing))
  const hint = $('hint')
  if (hint) hint.textContent = s.pairing ? `Open ${s.pairing.host}/pair and type ${s.pairing.code}.` : 'Tap: mark · Hold: talk · Double-tap: exit'
  document.body.dataset.live = String(s.paired && !s.pairing && s.mode !== 'paused')
}
