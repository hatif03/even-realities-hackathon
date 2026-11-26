import type { WebSocket } from 'ws'
import type { ClientMsg, Mode, ServerMsg, View } from '../../shared/protocol.ts'
import { FRAME } from '../../shared/protocol.ts'
import type { Db } from './db.ts'
import type { Desk } from './desk.ts'
import { lastSeconds, openLiveStt, pushUtterance, transcribeOnce, type LiveStt, type Role, type Utterance } from './ears.ts'
import { detect } from './detector.ts'
import { AUTO_CONFIDENCE, cardFor, keyOf, routeTelegram } from './cards.ts'
import type { TgUser } from './tg-user.ts'
import { llmConfigured } from './llm.ts'
import { scheduleCardFor } from './scheduler.ts'
import { googleEmail } from './google.ts'

export type Session = {
  deviceId: string
  mode(): Mode
  inject(text: string, role?: Role): void
  show(view: View): void
}

const STT_RETRY_MS = 30_000
const ROLES: Role[] = ['unknown', 'self', 'other']

// One connected pair of glasses (PRD §5.8, §6.2). Holds the RAM-only transcript and the STT stream.
export function runSession(ws: WebSocket, device: { id: string; mode: string }, db: Db, desk: Desk, tg?: TgUser): Session {
  let mode = (['ears', 'mark', 'paused'].includes(device.mode) ? device.mode : 'ears') as Mode
  const transcript: Utterance[] = []
  const key = process.env.DEEPGRAM_API_KEY
  let stt: LiveStt | null = null
  let sttDownUntil = 0
  let frameRole: Role = 'unknown'
  let tz = process.env.KEPT_TZ || 'UTC' // replaced by the glasses' zone on hello
  let view: View = desk.view()
  const send = (m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m))
  // Desk views are per user; the ambient mode is this device's.
  const show = (v: View) => send({ t: 'view', view: (view = v.type === 'ambient' ? { ...v, mode } : v) })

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
        const built = scheduled ?? (tg?.connected() ? await routeTelegram(cardFor(i), i, tg.resolve) : cardFor(i))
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
        // T-21/T-22: push-to-talk audio for Ask / Edit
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
        console.log(`[input] ${msg.kind} on ${msg.layout} from source ${msg.source}`)
        break
      case 'action':
        console.log(`[action] ${msg.actionId} on ${msg.cardId} v${msg.version}`)
        desk.act(msg.cardId, msg.actionId, msg.version, 'lens')
        break
      default:
        console.log(`[msg] ${msg.t}`)
    }
  })
  ws.on('close', () => stt?.close())

  return { deviceId: device.id, mode: () => mode, inject: onUtterance, show }
}
