// Speech pipeline (PRD §6.2). Audio is never stored; the transcript lives in RAM for 120 s.

export type Role = 'self' | 'other' | 'unknown'
export type Utterance = { t0: number; t1: number; text: string; role: Role }

const WINDOW_MS = 120_000

export function pushUtterance(list: Utterance[], u: Utterance, now = Date.now()) {
  list.push(u)
  while (list.length && list[0].t1 < now - WINDOW_MS) list.shift()
}

export function lastSeconds(list: Utterance[], seconds: number, now = Date.now()) {
  return list.filter((u) => u.t1 >= now - seconds * 1000)
}

// Folds one Deepgram live message into the utterance being built; returns its text when it ends.
// An utterance ends on `speech_final` (endpointing) or on `UtteranceEnd` (gap after the last word).
export function foldDeepgram(state: { parts: string[] }, msg: any): string | null {
  if (msg?.type === 'Results') {
    const text: string = msg.channel?.alternatives?.[0]?.transcript ?? ''
    if (msg.is_final && text) state.parts.push(text)
    return msg.speech_final ? flush(state) : null
  }
  return msg?.type === 'UtteranceEnd' ? flush(state) : null
}

function flush(state: { parts: string[] }) {
  if (!state.parts.length) return null
  const text = state.parts.join(' ').trim()
  state.parts = []
  return text || null
}

const LIVE_PARAMS = new URLSearchParams({
  model: 'nova-3',
  encoding: 'linear16',
  sample_rate: '16000',
  channels: '1',
  interim_results: 'true',
  endpointing: '300',
  utterance_end_ms: '1000',
  vad_events: 'true',
  smart_format: 'true',
  mip_opt_out: 'true', // keep our audio out of Deepgram's model-improvement program
})

export type LiveStt = { send(pcm: Uint8Array): void; close(): void }

// One Deepgram live stream per device session. Node's built-in WebSocket authenticates with the
// `token` subprotocol, the way Deepgram documents for clients that cannot set headers.
export function openLiveStt(key: string, onUtterance: (text: string) => void, onDown: (why: string) => void): LiveStt {
  const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${LIVE_PARAMS}`, ['token', key])
  const queue: Uint8Array[] = []
  const state = { parts: [] as string[] }
  let lastSent = Date.now()
  let closing = false

  // Deepgram closes a stream after ~10 s without data; a paused mic must not kill it.
  const keepAlive = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN && Date.now() - lastSent > 8000) {
      ws.send('{"type":"KeepAlive"}')
      lastSent = Date.now()
    }
  }, 4000)

  ws.onopen = () => queue.splice(0).forEach((f) => ws.send(f))
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') return
    let msg: unknown
    try {
      msg = JSON.parse(e.data)
    } catch {
      return
    }
    const text = foldDeepgram(state, msg)
    if (text) onUtterance(text)
  }
  ws.onclose = (e) => {
    clearInterval(keepAlive)
    if (!closing) onDown(`deepgram closed (${e.code}${e.reason ? ` ${e.reason}` : ''})`)
  }

  return {
    send(pcm) {
      lastSent = Date.now()
      if (ws.readyState === WebSocket.OPEN) ws.send(pcm)
      else if (ws.readyState === WebSocket.CONNECTING && queue.length < 50) queue.push(pcm)
    },
    close() {
      closing = true
      clearInterval(keepAlive)
      if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"CloseStream"}')
      ws.close()
    },
  }
}

// One-shot transcription of a buffer (Mark-only mode sends the last 30 s only when the wearer taps).
// A whole recorded file in any container Deepgram reads (a Telegram voice note is OGG/Opus).
export async function transcribeFile(key: string, audio: Uint8Array, mime: string): Promise<string> {
  const res = await fetch('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&mip_opt_out=true', {
    method: 'POST',
    headers: { authorization: `Token ${key}`, 'content-type': mime },
    body: new Uint8Array(audio),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`deepgram ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const j = (await res.json()) as any
  return String(j.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim()
}

export async function transcribeOnce(key: string, pcm: Uint8Array): Promise<string> {
  const qs = new URLSearchParams({ model: 'nova-3', encoding: 'linear16', sample_rate: '16000', channels: '1', smart_format: 'true', mip_opt_out: 'true' })
  const res = await fetch(`https://api.deepgram.com/v1/listen?${qs}`, {
    method: 'POST',
    headers: { authorization: `Token ${key}`, 'content-type': 'application/octet-stream' },
    body: new Uint8Array(pcm), // a fresh ArrayBuffer-backed copy (fetch body typing)
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`deepgram ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const j = (await res.json()) as any
  return String(j.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim()
}
