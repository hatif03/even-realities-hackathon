import type { WebSocket } from 'ws'
import type { ClientMsg, Mode, ServerMsg, View } from '../../shared/protocol.ts'
import { FRAME } from '../../shared/protocol.ts'
import type { Db } from './db.ts'
import type { Desk } from './desk.ts'
import { openLiveStt, pushUtterance, type LiveStt, type Role, type Utterance } from './ears.ts'

export type Session = {
  deviceId: string
  inject(text: string, role?: Role): void
  show(view: View): void
}

const STT_RETRY_MS = 30_000
const ROLES: Role[] = ['unknown', 'self', 'other']

// One connected pair of glasses (PRD §5.8, §6.2). Holds the RAM-only transcript and the STT stream.
export function runSession(ws: WebSocket, device: { id: string; mode: string }, db: Db, desk: Desk): Session {
  let mode = (['ears', 'mark', 'paused'].includes(device.mode) ? device.mode : 'ears') as Mode
  const transcript: Utterance[] = []
  const key = process.env.DEEPGRAM_API_KEY
  let stt: LiveStt | null = null
  let sttDownUntil = 0
  let frameRole: Role = 'unknown'
  let view: View = desk.view()
  const send = (m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m))
  // Desk views are per user; the ambient mode is this device's.
  const show = (v: View) => send({ t: 'view', view: (view = v.type === 'ambient' ? { ...v, mode } : v) })

  function onUtterance(text: string, role: Role = frameRole) {
    const now = Date.now()
    pushUtterance(transcript, { t0: now, t1: now, text, role }, now)
    if (process.env.KEPT_DEV_LOG_TRANSCRIPT === '1') console.log(`[heard:${role}] ${text}`)
    // Wed (T-10): detector runs here on the last few utterances.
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
        console.log(`[mark] ${buf.length - 1} bytes of buffered audio`) // T-15: pre-recorded STT → detector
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
        show(desk.view())
        break
      case 'mode':
        setMode(msg.mode)
        break
      case 'mark':
        console.log(`[mark] last 30 s of transcript: ${transcript.length} utterances`) // T-15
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

  return { deviceId: device.id, inject: onUtterance, show }
}
