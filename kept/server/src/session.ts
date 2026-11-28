import type { WebSocket } from 'ws'
import type { AnswerView, ClientMsg, Mode, PanelView, ServerMsg, View } from '../../shared/protocol.ts'
import { MENU } from '../../shared/protocol.ts'
import { briefPanel, statusPanel } from './panels.ts'
import type { Routines } from './routines.ts'
import { sayTime } from './scheduler.ts'
import { randomUUID } from 'node:crypto'
import { ask, rewriteDraft } from './ask.ts'
import { FRAME } from '../../shared/protocol.ts'
import type { Db } from './db.ts'
import type { Desk } from './desk.ts'
import { lastSeconds, openLiveStt, pushUtterance, transcribeOnce, type LiveStt, type Role, type Utterance } from './ears.ts'
import { detect } from './detector.ts'
import { AUTO_CONFIDENCE, cardFor, keyOf, routeEmail, routeTelegram } from './cards.ts'
import type { TgUser } from './tg-user.ts'
import type { Jobs } from './jobs.ts'
import { llmConfigured } from './llm.ts'
import { findEmail, scheduleCardFor } from './scheduler.ts'
import { googleEmail } from './google.ts'

export type Session = {
  deviceId: string
  mode(): Mode
  inject(text: string, role?: Role): void
  ask(question: string): Promise<void>
  edit(cardId: string, instruction: string): Promise<void>
  panel(kind: 'brief' | 'status'): Promise<void>
  show(view: View): void
  view(): View
}

const STT_RETRY_MS = 30_000
const ROLES: Role[] = ['unknown', 'self', 'other']

// One connected pair of glasses (PRD §5.8, §6.2). Holds the RAM-only transcript and the STT stream.
export function runSession(ws: WebSocket, device: { id: string; mode: string }, db: Db, desk: Desk, tg?: TgUser, extra: { jobs?: Jobs; routines?: Routines; onTz?: (tz: string) => void } = {}): Session {
  let mode = (['ears', 'mark', 'paused'].includes(device.mode) ? device.mode : 'ears') as Mode
  const transcript: Utterance[] = []
  const key = process.env.DEEPGRAM_API_KEY
  let stt: LiveStt | null = null
  let sttDownUntil = 0
  let frameRole: Role = 'unknown'
  let tz = process.env.KEPT_TZ || 'UTC' // replaced by the glasses' zone on hello
  let view: View = desk.view()
  let deskView: View = view
  let overlay: AnswerView | PanelView | null = null // an Ask answer stays up until dismissed; Desk updates wait behind it
  const send = (m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m))
  // Desk views are per user; the ambient mode is this device's.
  const present = (v: View) => send({ t: 'view', view: (view = v.type === 'ambient' ? { ...v, mode } : v) })
  function show(v: View) {
    deskView = v
    if (!overlay) present(v)
  }
  const showOverlay = (o: AnswerView | PanelView) => present((overlay = o))
  function clearOverlay() {
    overlay = null
    present(deskView)
  }

  // Ask: a spoken question → "Thinking…" → answer + source. Cancel or Done returns to the Desk.
  async function runAsk(question: string) {
    const id = randomUUID()
    const base = { type: 'answer' as const, id, question }
    showOverlay({ ...base, answer: 'Thinking…', source: question.slice(0, 60), actions: [{ id: 'cancel', label: 'Cancel' }] })
    try {
      const a = await ask(question, { db, tz, google: Boolean(googleEmail(db)), telegram: tg?.connected() ? tg.search : null })
      if (overlay?.id !== id) return // cancelled while thinking
      const say = (answer: string, source = '') => void showOverlay({ ...base, answer, source, actions: [{ id: 'done', label: 'Got it' }] })
      const jobs = extra.jobs
      if (a.intent === 'task' && jobs) {
        // Work, not a question: it runs in the background and a card arrives when it's done.
        jobs.enqueue('task', a.title ?? 'Task', { request: question })
        console.log(`[ask] started job: ${a.title}`)
        return say("Started. Keep going — I'll put a card up when it's done.", `JOB · ${a.title}`)
      }
      if (a.intent === 'routine' && extra.routines) {
        try {
          const r = extra.routines.add(a.title ?? 'Routine', question, a.days ?? [], a.at ?? '')
          const days = r.days.length === 7 ? 'Every day' : r.days.join(' ')
          return say(`${days} at ${sayTime(r.at)}: ${r.title}. Each run lands as a card and a Doc. Turn it off on the dashboard.`, 'ROUTINE · saved')
        } catch (err) {
          return say((err as Error).message, 'ROUTINE')
        }
      }
      if (a.intent === 'brief') return void runPanel('brief')
      if (a.intent === 'status') return void runPanel('status')
      if (a.intent === 'jobs' || a.intent === 'stop') {
        const live = (jobs?.list(10) ?? []).filter((j) => ['queued', 'running', 'needs_input'].includes(j.status))
        if (!live.length) return say('Nothing is running in the background.', 'JOBS')
        if (a.intent === 'stop') {
          jobs!.cancel(live[0].id)
          return say(`Stopped: ${live[0].title}.`, 'JOBS')
        }
        const line = live.map((j) => `${j.title}: ${j.status === 'needs_input' ? 'needs your answer' : j.progress || `${j.steps} steps done`}`).join(' · ')
        return say(line, `JOBS · ${live.length} running`)
      }
      console.log(`[ask] ${a.snippets} items · ${a.source || 'no source'}`)
      if (overlay?.id === id) showOverlay({ ...base, answer: a.answer, source: a.source, actions: [{ id: 'done', label: 'Done' }] })
    } catch (err) {
      console.warn('[ask] failed:', (err as Error).message)
      if (overlay?.id === id) showOverlay({ ...base, answer: "Couldn't answer that right now.", source: '', actions: [{ id: 'done', label: 'Done' }] })
    }
  }

  // Brief / Status panels: "Preparing…" at once, then the dense two-column read.
  async function runPanel(kind: 'brief' | 'status') {
    const id = randomUUID()
    const actions = [{ id: 'done', label: 'Got it' }]
    showOverlay({ type: 'panel', id, head: kind === 'brief' ? 'BRIEF · preparing…' : 'STATUS · reading Notion…', left: [], right: [], foot: '', actions })
    try {
      const openItems = desk.list().filter((c) => c.status === 'pending' || c.status === 'held').map((c) => c.action)
      const p = kind === 'brief' ? await briefPanel(db, { tz, tg: tg ?? null, openItems }) : await statusPanel(db, tz)
      if (overlay?.id === id) showOverlay({ type: 'panel', id, ...p, actions })
    } catch (err) {
      console.warn(`[${kind}] failed:`, (err as Error).message)
      if (overlay?.id === id) showOverlay({ type: 'panel', id, head: `${kind.toUpperCase()} · unavailable right now`, left: ['Try again shortly'], right: [], foot: '', actions })
    }
  }

  // Edit by voice: "make it shorter" → the card's draft is rewritten; still unsent until a tap.
  async function runEdit(cardId: string, instruction: string) {
    const draft = desk.draftOf(cardId)
    if (!draft) return show({ type: 'notice', text: 'Nothing to edit on that card' })
    try {
      const text = await rewriteDraft(draft, instruction)
      if (text) desk.updateDraft(cardId, text)
    } catch (err) {
      console.warn('[edit] failed:', (err as Error).message)
    }
  }

  // Push-to-talk audio: collected while the wearer holds (≤ 20 s), transcribed once on release.
  let ptt: { purpose: 'ask' | 'edit'; cardId?: string; frames: Buffer[] } | null = null
  async function endPtt() {
    if (!ptt) return
    const { purpose, cardId, frames } = ptt
    ptt = null
    if (!key || !frames.length) return
    const text = await transcribeOnce(key, Buffer.concat(frames)).catch((err) => (console.warn('[ptt] transcription failed:', err.message), ''))
    if (!text) return show({ type: 'notice', text: "Didn't catch that" })
    console.log(`[ptt:${purpose}] ${text.length} chars`)
    if (purpose === 'edit' && cardId) await runEdit(cardId, text)
    else await runAsk(text)
  }

  function onUtterance(text: string, role: Role = frameRole) {
    const now = Date.now()
    pushUtterance(transcript, { t0: now, t1: now, text, role }, now)
    if (process.env.KEPT_DEV_LOG_TRANSCRIPT === '1') console.log(`[heard:${role}] ${text}`)
    desk.heard()
    void detectNow(false)
  }

  // One detection at a time; speech that arrives meanwhile is read by the next run (so a card is never
  // built from words the model did not see). `force` = the wearer pressed Mark: best item, lower bar.
  const handled = new Set<string>()
  const recent: string[] = []
  let detecting = false
  let again: boolean | null = null
  async function detectNow(force: boolean) {
    if (!llmConfigured()) return
    if (detecting) return void (again = Boolean(again) || force)
    detecting = true
    try {
      const lines = lastSeconds(transcript, force ? 30 : 20).slice(-6)
      if (!lines.length) return void (force && show({ type: 'notice', text: 'Nothing to keep in the last 30 s' }))
      const { items, ms } = await detect(lines, { now: new Date(), tz, handled: recent, force })
      const fresh = items.filter((i) => !handled.has(keyOf(i)) && i.confidence >= (force ? 0.4 : AUTO_CONFIDENCE))
      console.log(`[detect] ${ms} ms · ${items.length} found · ${fresh.length} carded${force ? ' (mark)' : ''}`)
      for (const i of force ? fresh.slice(0, 1) : fresh) {
        handled.add(keyOf(i))
        recent.push(i.action)
        if (recent.length > 10) recent.shift()
        const scheduled = i.kind === 'schedule_request' && googleEmail(db) ? await scheduleCardFor(db, i, tz).catch((err) => (console.warn('[schedule] failed:', err.message), null)) : null
        // Channel: the person's Telegram chat first, then their email address, else no Send (edit or hold).
        const base = cardFor(i)
        let built = scheduled ?? (tg?.connected() ? await routeTelegram(base, i, tg.resolve) : base)
        if (!scheduled && built.approval?.kind !== 'telegram.send' && googleEmail(db)) {
          const byEmail = await routeEmail(base, i, (who) => findEmail(db, who))
          if (byEmail.approval?.kind === 'gmail.send') built = byEmail
        }
        desk.add(built.card, built.approval)
      }
      if (force && !fresh.length) show({ type: 'notice', text: 'Nothing to keep in the last 30 s' })
    } catch (err) {
      console.warn('[detect] failed:', (err as Error).message)
    } finally {
      detecting = false
      if (again !== null) {
        const f = again
        again = null
        void detectNow(f)
      }
    }
  }

  function ensureStt() {
    if (stt || !key || mode !== 'ears' || Date.now() < sttDownUntil) return
    stt = openLiveStt(key, (t) => onUtterance(t), (why) => {
      console.warn(`[stt] ${why}; retry in 30 s`)
      stt = null
      sttDownUntil = Date.now() + STT_RETRY_MS
      show({ type: 'notice', text: '! Transcription down · Mark only' })
      setTimeout(() => view.type === 'notice' && show(desk.view()), STT_RETRY_MS)
    })
  }

  function setMode(next: Mode) {
    mode = next
    db.prepare('UPDATE devices SET mode = ? WHERE id = ?').run(mode, device.id)
    if (mode !== 'ears') {
      stt?.close()
      stt = null
    }
    if (view.type === 'ambient') show(desk.view())
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const buf = data as Buffer
      if (buf[0] === FRAME.stream && mode === 'ears') {
        frameRole = ROLES[buf[1]] ?? 'unknown'
        ensureStt()
        stt?.send(buf.subarray(3))
      } else if (buf[0] === FRAME.mark) {
        // Mark-only: the phone held the last 30 s and sends it only now; transcribe, then detect.
        if (key && buf.length > 1601) {
          transcribeOnce(key, buf.subarray(1))
            .then((text) => {
              if (text) pushUtterance(transcript, { t0: Date.now(), t1: Date.now(), text, role: 'unknown' })
              return detectNow(true)
            })
            .catch((err) => console.warn('[mark] transcription failed:', err.message))
        }
      } else if (buf[0] === FRAME.ptt) {
        if (ptt && ptt.frames.length < 200) ptt.frames.push(Buffer.from(buf.subarray(1)))
      }
      return
    }
    let msg: ClientMsg
    try {
      msg = JSON.parse(String(data))
    } catch {
      return
    }
    switch (msg.t) {
      case 'hello':
        if (msg.mode !== mode) setMode(msg.mode)
        desk.setTimeZone(msg.tz)
        try {
          new Intl.DateTimeFormat('en', { timeZone: msg.tz })
          tz = msg.tz
          extra.onTz?.(tz)
        } catch {
          /* unknown zone: keep the default */
        }
        show(desk.view())
        break
      case 'mode':
        setMode(msg.mode)
        break
      case 'mark':
        void detectNow(true)
        break
      case 'input':
        if (msg.kind === 'menu' && msg.itemId === MENU.brief) void runPanel('brief')
        if (msg.kind === 'menu' && msg.itemId === MENU.status) void runPanel('status')
        console.log(`[input] ${msg.kind} on ${msg.layout} from source ${msg.source}`)
        break
      case 'ptt':
        if (msg.phase === 'start') ptt = { purpose: msg.purpose, cardId: msg.cardId, frames: [] }
        else void endPtt()
        break
      case 'action':
        if (overlay && msg.cardId === overlay.id) {
          clearOverlay()
          break
        }
        console.log(`[action] ${msg.actionId} on ${msg.cardId} v${msg.version}`)
        desk.act(msg.cardId, msg.actionId, msg.version, 'lens')
        break
      default:
        console.log(`[msg] ${msg.t}`)
    }
  })
  ws.on('close', () => stt?.close())

  return { deviceId: device.id, mode: () => mode, inject: onUtterance, show, ask: runAsk, edit: runEdit, panel: runPanel, view: () => view }
}
