// `npm run check`: asserts on pairing, the transcript window, Deepgram folding, and the real
// HTTP + WebSocket paths on an ephemeral port. No keys or network needed.
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import WebSocket from 'ws'
import { CLOSE_UNPAIRED, FRAME } from '../../shared/protocol.ts'
import { openDb } from './db.ts'
import { createApp } from './app.ts'
import { confirmPairing, deviceForToken, pairingStatus, startPairing } from './pairing.ts'
import { foldDeepgram, lastSeconds, pushUtterance, type Utterance } from './ears.ts'

// Pairing: single-use code, token handed out once, expiry.
{
  const db = openDb(':memory:')
  const p = startPairing(db, 1000)
  assert.equal(pairingStatus(db, p.pairId, 1000).state, 'waiting')
  assert.equal(confirmPairing(db, p.code === '000000' ? '000001' : '000000', 1000), 'bad')
  assert.equal(confirmPairing(db, p.code, 1000), 'ok')
  const s = pairingStatus(db, p.pairId, 1000)
  assert.equal(s.state, 'paired')
  assert.ok('deviceToken' in s && s.deviceToken)
  assert.equal('deviceToken' in pairingStatus(db, p.pairId, 1000), false, 'token is handed out once')
  assert.ok(deviceForToken(db, s.deviceToken!))
  assert.equal(deviceForToken(db, 'wrong'), undefined)
  assert.equal(confirmPairing(db, p.code, 1000), 'bad', 'codes are single use')
  const old = startPairing(db, 0)
  assert.equal(pairingStatus(db, old.pairId, 11 * 60_000).state, 'expired')
}

// Transcript keeps 120 s.
{
  const list: Utterance[] = []
  pushUtterance(list, { t0: 0, t1: 0, text: 'old', role: 'self' }, 0)
  pushUtterance(list, { t0: 125_000, t1: 125_000, text: 'new', role: 'self' }, 125_000)
  assert.deepEqual(list.map((u) => u.text), ['new'])
  assert.equal(lastSeconds(list, 30, 140_000).length, 1)
}

// Deepgram: finals accumulate; speech_final or UtteranceEnd closes the utterance; interims ignored.
{
  const st = { parts: [] as string[] }
  const r = (transcript: string, is_final: boolean, speech_final = false) =>
    ({ type: 'Results', is_final, speech_final, channel: { alternatives: [{ transcript }] } })
  assert.equal(foldDeepgram(st, r("I'll", false)), null)
  assert.equal(foldDeepgram(st, r("I'll send you", true)), null)
  assert.equal(foldDeepgram(st, r('the deck tonight', true, true)), "I'll send you the deck tonight")
  assert.equal(foldDeepgram(st, { type: 'UtteranceEnd' }), null, 'nothing pending')
  foldDeepgram(st, r('Thursday at noon?', true))
  assert.equal(foldDeepgram(st, { type: 'UtteranceEnd' }), 'Thursday at noon?')
  assert.equal(foldDeepgram(st, { type: 'SpeechStarted' }), null)
}

// HTTP + WebSocket end to end.
{
  process.env.DEBUG_TOKEN = 'selfcheck'
  const db = openDb(':memory:')
  const { server, sessions } = createApp(db)
  await new Promise<void>((ok) => server.listen(0, ok))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const { pairId, code } = await (await fetch(`${base}/pair/start`, { method: 'POST' })).json()
  assert.equal((await (await fetch(`${base}/pair/status?pairId=${pairId}`)).json()).state, 'waiting')
  const confirm = await fetch(`${base}/pair/confirm`, { method: 'POST', body: JSON.stringify({ code }) })
  assert.equal(confirm.status, 200)
  const { deviceToken } = await (await fetch(`${base}/pair/status?pairId=${pairId}`)).json()
  assert.ok(deviceToken)
  assert.match(await (await fetch(`${base}/pair`)).text(), /Pair your glasses/)

  // Unknown token → closed with CLOSE_UNPAIRED so the plugin re-pairs.
  const bad = new WebSocket(`${base.replace('http', 'ws')}/ws?token=nope`)
  assert.equal(await new Promise((ok) => bad.on('close', (c) => ok(c))), CLOSE_UNPAIRED)

  // Paired device → hello answered with the ambient view; a mode change round-trips.
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${deviceToken}`)
  const views: any[] = []
  ws.on('message', (d) => views.push(JSON.parse(String(d))))
  await new Promise((ok) => ws.on('open', ok))
  ws.send(JSON.stringify({ t: 'hello', mode: 'ears', launch: 'glassesMenu', sdk: '0.0.16', tz: 'Asia/Dubai' }))
  ws.send(JSON.stringify({ t: 'mode', mode: 'mark' }))
  ws.send(Buffer.from([FRAME.stream, 0, 0, 1, 2, 3, 4])) // ignored in mark mode, must not crash
  await new Promise((ok) => setTimeout(ok, 150))
  assert.equal(views[0]?.view?.type, 'ambient')
  assert.equal(views.at(-1)?.view?.mode, 'mark')
  assert.equal(sessions.size, 1)

  const say = await fetch(`${base}/dev/say`, { method: 'POST', headers: { authorization: 'Bearer selfcheck' }, body: JSON.stringify({ text: 'hi' }) })
  assert.equal((await say.json()).delivered, 1)
  assert.equal((await fetch(`${base}/dev/say`, { method: 'POST', body: '{}' })).status, 404, '/dev/* needs the debug token')

  ws.close()
  server.close()
}

console.log('server selfcheck: ok')
