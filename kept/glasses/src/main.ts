import './companion.css'
import { AudioInputSource, CreateStartUpPageContainer, ImageRawDataUpdate, ImageRawDataUpdateResult, RebuildPageContainer, StartUpPageCreateResult, TextContainerUpgrade, waitForEvenAppBridge, type AudioEventPayload } from '@evenrealities/even_hub_sdk'
import { CLOSE_UNPAIRED, FRAME, ROLE, type ClientMsg, type Mode, type ServerMsg, type View } from '../../shared/protocol.ts'
import { ambientPage, answerPage, artKey, cardPage, panelPage, deskPage, noticePage, MENU, pairPage, shapeOf, toContainer, undoPage, type ImagePart, type Page, type TextPart } from './layouts.ts'
import { artPng } from './art.ts'
import { renderCompanion } from './companion.ts'
import { route, type Intent } from './input.ts'
import { frame, levelGlyph, ring } from './audio.ts'

const SERVER = (import.meta.env.VITE_KEPT_SERVER as string | undefined) ?? 'http://localhost:8787'
const TOKEN_KEY = 'kept.deviceToken'
const MODE_KEY = 'kept.mode'
const UPGRADE_MS = 250 // ≤ 4 Hz per container (PRD G-13)

const bridge = await waitForEvenAppBridge()
let launch = 'glassesMenu'
bridge.onLaunchSource((s) => (launch = s)) // pushed once, so registered first (G-1)

// ── State ────────────────────────────────────────────────────────────────────
let mode: Mode = ((await bridge.getLocalStorage(MODE_KEY)) as Mode) || 'ears'
let view: View = { type: 'notice', text: '● Kept · connecting…' }
let pair: { code: string; host: string } | null = null
let token = ''
let ws: WebSocket | null = null
let micStarted = false
let ptt: { purpose: 'ask' | 'edit'; cardId?: string; timer: ReturnType<typeof setTimeout> } | null = null
let undoStart = 0
const meter = ['▁', '▁', '▁']
const marks = ring()

const send = (m: ClientMsg) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))

// ── Rendering: one page at a time; same shape → upgrade text, new shape → rebuild ──────────────
function pageNow(): Page {
  if (pair) return pairPage(pair.code, pair.host)
  const listening = ptt ? `Listening ${['━━──', '─━━─', '──━━'][Math.floor(Date.now() / 500) % 3]}` : null
  switch (view.type) {
    case 'ambient':
      return ambientPage({ ...view, mode }, meter.join(''), listening)
    case 'card':
      return cardPage(view, mode, listening)
    case 'undo':
      return undoPage(view, view.ms - (Date.now() - undoStart), mode)
    case 'desk':
      return deskPage(view, mode)
    case 'notice':
      return noticePage(view, mode)
    case 'answer':
      return answerPage(view, mode)
    case 'panel':
      return panelPage(view, mode)
  }
}

let shown: Page | null = null
let created = false
let generation = 0
let ui: Promise<unknown> = Promise.resolve()
const lastSent = new Map<number, number>()
const pending = new Map<number, ReturnType<typeof setTimeout>>()
const queue = (fn: () => Promise<unknown>) => (ui = ui.then(fn).catch((e) => console.error('[ui]', e)))

function draw() {
  const next = pageNow()
  if (shown && shapeOf(shown) === shapeOf(next)) {
    const before = shown
    shown = next
    for (const p of next.parts) {
      const old = before.parts.find((o) => o.id === p.id)
      if (p.kind === 'text' && old?.kind === 'text' && (old.content !== p.content || old.color !== p.color)) upgrade(p.id)
      if (p.kind === 'image' && old?.kind === 'image' && artKey(old) !== artKey(p)) paint(p)
    }
    mirror(next)
    return
  }
  shown = next
  generation++
  pending.forEach(clearTimeout)
  pending.clear()
  const payload = toContainer(next)
  queue(async () => {
    if (created) return bridge.rebuildPageContainer(new RebuildPageContainer(payload))
    const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(payload))
    created = result === StartUpPageCreateResult.success
    // A WebView reload keeps the glasses' startup page, so a second create is refused: rebuild instead.
    if (!created) created = await bridge.rebuildPageContainer(new RebuildPageContainer(payload))
    if (!created) console.error('[ui] page could not be created', result)
  })
  next.parts.forEach((p) => p.kind === 'image' && paint(p)) // images are created empty
  mirror(next)
}

// One image send at a time (SDK rule), skipped if the page changed before its turn.
function paint(part: ImagePart) {
  const gen = generation
  queue(async () => {
    if (gen !== generation) return
    const png = await artPng(part.art, part.w, part.h)
    if (gen !== generation) return
    const result = await bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: part.id, containerName: part.name, imageData: png }))
    if (result !== ImageRawDataUpdateResult.success) console.warn('[ui] image', part.name, result)
  })
}

// Throttled per container; when the timer fires it sends whatever is newest.
function upgrade(id: number) {
  if (pending.has(id)) return
  const gen = generation
  const wait = Math.max(0, UPGRADE_MS - (Date.now() - (lastSent.get(id) ?? 0)))
  pending.set(id, setTimeout(() => {
    pending.delete(id)
    const part = shown?.parts.find((p): p is TextPart => p.id === id && p.kind === 'text')
    if (gen !== generation || !part) return
    lastSent.set(id, Date.now())
    queue(() => bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: part.id, containerName: part.name, content: part.content, ...(part.color === undefined ? {} : { textColor: part.color }) })))
    mirror(shown!)
  }, wait))
}

// The phone-side companion page mirrors the lens and shows state (Even app WebView / simulator).
const mirror = (page: Page) => renderCompanion(page, { mode, view, paired: Boolean(token), pairing: pair })

// ── Audio (PRD §5.5) ───────────────────────────────────────────────────────────
async function micOn() {
  if (mode === 'paused') return
  micStarted = true
  for (const source of [AudioInputSource.Glasses, AudioInputSource.Glasses, AudioInputSource.Phone]) {
    if (await bridge.audioControl(true, source)) return
  }
  console.error('[mic] unavailable')
}

function onAudio(a: AudioEventPayload) {
  const pcm = a.audioPcm
  meter.shift()
  meter.push(levelGlyph(pcm))
  const open = ws?.readyState === WebSocket.OPEN
  if (ptt && open) ws!.send(frame([FRAME.ptt], pcm))
  else if (mode === 'ears' && open) ws!.send(frame([FRAME.stream, ROLE[a.speakerRole as keyof typeof ROLE] ?? 0, a.source === AudioInputSource.Phone ? 1 : 0], pcm))
  else if (mode === 'mark') marks.push(pcm)
  if (view.type === 'ambient') draw()
}

function mark() {
  if (mode === 'mark') {
    if (marks.size && ws?.readyState === WebSocket.OPEN) ws.send(frame([FRAME.mark], marks.drain()))
  } else send({ t: 'mark' })
}

async function setMode(next: Mode) {
  if (next === mode) return
  const wasPaused = mode === 'paused'
  mode = next
  await bridge.setLocalStorage(MODE_KEY, mode)
  if (mode === 'paused') {
    await bridge.audioControl(false)
    setTimeout(() => mode === 'paused' && setMode('ears'), 10 * 60_000)
  } else if (wasPaused) await micOn()
  if (mode !== 'mark') marks.drain()
  send({ t: 'mode', mode, ...(mode === 'paused' ? { until: new Date(Date.now() + 10 * 60_000).toISOString() } : {}) })
  draw()
}

function pttStart(purpose: 'ask' | 'edit', cardId?: string) {
  if (ptt || mode === 'paused') return
  ptt = { purpose, cardId, timer: setTimeout(pttEnd, 20_000) } // G-23: 20 s cap
  send({ t: 'ptt', phase: 'start', purpose, cardId })
  draw()
}
function pttEnd() {
  if (!ptt) return
  clearTimeout(ptt.timer)
  send({ t: 'ptt', phase: 'end', purpose: ptt.purpose, cardId: ptt.cardId })
  ptt = null
  draw()
}

// ── Input (PRD §5.4) ───────────────────────────────────────────────────────────
function onIntent(i: Intent & { source: number }) {
  if (i.k === 'exit') return void bridge.shutDownPageContainer(1) // system exit dialog (store rule)
  if (i.k === 'closed') return shutdown()
  send({ t: 'input', kind: i.k, source: i.source, layout: shown?.layout ?? '', ...(i.k === 'click' ? { index: i.index } : {}), ...(i.k === 'menu' ? { itemId: i.id } : {}) })
  if (pair) return void (i.k === 'click' && startPairing())
  if (i.k === 'menu') {
    if (i.id === MENU.ask) return ptt ? pttEnd() : pttStart('ask')
    if (i.id === MENU.mode) return void setMode(mode === 'mark' ? 'ears' : 'mark')
    if (i.id === MENU.pause) return void setMode(mode === 'paused' ? 'ears' : 'paused')
    return // Wrap up / Desk: the server answers the input with a view
  }
  if (ptt && (i.k === 'longEnd' || i.k === 'click')) return pttEnd()
  if (i.k === 'long') return view.type === 'card' ? pttStart('edit', view.id) : pttStart('ask')
  if (i.k !== 'click') return // scroll: sent as input; the server decides
  switch (view.type) {
    case 'ambient':
      return mark()
    case 'card': {
      const a = view.actions[i.index]
      if (a?.id === 'edit') return pttStart('edit', view.id) // the row is the fallback for long press
      if (a) send({ t: 'action', cardId: view.id, actionId: a.id, version: view.version })
      return
    }
    case 'undo':
      return void send({ t: 'action', cardId: view.cardId, actionId: 'undo', version: 0 })
    case 'answer':
    case 'panel': {
      const a = view.actions[i.index]
      if (a) send({ t: 'action', cardId: view.id, actionId: a.id, version: 0 })
      return
    }
    case 'desk': {
      const it = view.items[i.index]
      if (it) send({ t: 'action', cardId: 'desk', actionId: it.id, version: 0 })
      return
    }
    case 'notice':
      if (!token) void startPairing()
      else if (!ws) connect(token)
      return
  }
}

// ── Pairing and connection ─────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let pairGen = 0
async function startPairing() {
  const gen = ++pairGen
  try {
    const { code, pairId } = await (await fetch(`${SERVER}/pair/start`, { method: 'POST' })).json()
    pair = { code, host: SERVER.replace(/^https?:\/\//, '') }
    draw()
    while (gen === pairGen) {
      await sleep(2000)
      const s = await (await fetch(`${SERVER}/pair/status?pairId=${encodeURIComponent(pairId)}`)).json()
      if (gen !== pairGen) return
      if (s.state === 'paired' && s.deviceToken) {
        await bridge.setLocalStorage(TOKEN_KEY, s.deviceToken)
        pair = null
        return connect(s.deviceToken)
      }
      if (s.state !== 'waiting') return startPairing()
    }
  } catch {
    if (gen !== pairGen) return
    pair = null
    view = { type: 'notice', text: '! Server unreachable · retrying' }
    draw()
    // A server restart mid-pairing heals on its own; a tap still retries at once.
    await sleep(3000)
    if (gen === pairGen && !token) void startPairing()
  }
}

let backoff = 500
let retry: ReturnType<typeof setTimeout> | undefined
function connect(t: string) {
  token = t
  clearTimeout(retry)
  const sock = new WebSocket(`${SERVER.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(t)}`)
  ws = sock
  sock.onopen = () => {
    backoff = 500
    send({ t: 'hello', mode, launch, sdk: '0.0.16', tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
    if (!micStarted) void micOn() // the mic starts only once Kept is paired and connected
  }
  sock.onmessage = (e) => {
    if (typeof e.data !== 'string') return
    const m = JSON.parse(e.data) as ServerMsg
    if (m.t !== 'view') return
    view = m.view
    if (view.type === 'undo') undoStart = Date.now()
    draw()
  }
  sock.onclose = (e) => {
    if (ws !== sock) return
    ws = null
    if (e.code === CLOSE_UNPAIRED) {
      token = ''
      void bridge.setLocalStorage(TOKEN_KEY, '')
      return void startPairing()
    }
    view = { type: 'notice', text: '! Offline · retrying' } // never a blank lens (G-16)
    draw()
    retry = setTimeout(() => connect(t), backoff)
    backoff = Math.min(backoff * 2, 8000)
  }
}

function shutdown() {
  unsubscribe()
  clearInterval(ticker)
  if (micStarted) void bridge.audioControl(false)
  ws?.close()
}

// ── Boot ───────────────────────────────────────────────────────────────────────
const unsubscribe = bridge.onEvenHubEvent((event) => {
  if (event.audioEvent) onAudio(event.audioEvent)
  const intent = route(event)
  if (intent) onIntent(intent)
})
const ticker = setInterval(() => (view.type === 'undo' || view.type === 'ambient' || ptt) && draw(), 500) // undo bar + "Listening" animation
window.addEventListener('beforeunload', shutdown)

draw() // the startup page must exist before the glasses mic can open (G-5)
await ui
const saved = await bridge.getLocalStorage(TOKEN_KEY)
if (saved) connect(saved)
else void startPairing()
