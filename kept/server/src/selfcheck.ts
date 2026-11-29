// `npm run check`: asserts on pairing, the transcript window, Deepgram folding, and the real
// HTTP + WebSocket paths on an ephemeral port. No keys or network needed.
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import WebSocket from 'ws'
import { CLOSE_UNPAIRED, FRAME } from '../../shared/protocol.ts'
import type { AmbientView, CardView, NoticeView, UndoView, View } from '../../shared/protocol.ts'
import { createDesk } from './desk.ts'
import { randomBytes } from 'node:crypto'
import { getSecret, getSetting, putSecret, unseal } from './secrets.ts'
import { cardFor, dueText, keyOf, routeEmail, routeTelegram } from './cards.ts'
import { gfetch, sendEmail } from './google.ts'
import { finishNotion, notionApi, notionAuthUrl } from './notion.ts'
import { createJobs, type Job, type JobCtx } from './jobs.ts'
import { localHHMM, plan, sayTime, scheduleCard, zonedToUtc } from './scheduler.ts'
import type { Detected } from './detector.ts'
import { openDb } from './db.ts'
import { createRoutines, due } from './routines.ts'
import { factLine } from './crustdata.ts'
import { briefColumns } from './panels.ts'
import { plausibleMessage } from './llm.ts'
import { startMulti } from './multi.ts'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { isAutomated, mailCard, telegramCard } from './inbox.ts'
import { createApp } from './app.ts'
import { confirmPairing, deviceForToken, pairingStatus, startPairing } from './pairing.ts'
import { foldDeepgram, lastSeconds, pushUtterance, type Utterance } from './ears.ts'

// Secrets at rest: sealed values round-trip, and tampering is detected.
{
  process.env.KEPT_ENC_KEY = randomBytes(32).toString('base64')
  const db = openDb(':memory:')
  putSecret(db, 'google.refresh', 'refresh-123')
  assert.equal(getSecret(db, 'google.refresh'), 'refresh-123')
  const raw = (db.prepare("SELECT value FROM secrets WHERE name = 'google.refresh'").get() as { value: string }).value
  assert.ok(!raw.includes('refresh-123'), 'stored sealed, not plain')
  const bad = Buffer.from(raw, 'base64')
  bad[bad.length - 1] ^= 1
  assert.throws(() => unseal(bad.toString('base64')), 'tampered ciphertext is rejected')
}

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

// Desk + approvals (PRD §6.7): version check, undo, exactly-once send, ranking, later/drop,
// failed send, and restart reconciliation.
{
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const newCard = (head: string, priority = 50) => ({ kind: 'promise' as const, head, action: 'Send Sam the deck', detail: 'Telegram → Sam\n+ Deck.pdf', actions: [{ id: 'send', label: 'Send' }], flags: [], priority })
  const sending = { kind: 'dev.log', payload: { to: 'sam', text: 'deck' }, label: 'Sending to Sam' }

  const db = openDb(':memory:')
  const shown: View[] = []
  let calls = 0
  const desk = createDesk(db, (v) => shown.push(v), { holdMs: 40, noticeMs: 20, execute: async () => (calls++, { ok: true }) })
  const last = () => shown.at(-1)!

  const a = desk.add(newCard('A'), sending)
  assert.equal(last().type, 'card')
  desk.act(a, 'send', 2)
  assert.equal(last().type, 'card', 'a stale version cannot approve')
  desk.act(a, 'send', 1)
  assert.deepEqual([last().type, (last() as UndoView).head, (last() as UndoView).label], ['undo', 'Telegram → Sam', 'Sending to Sam'])
  desk.act(a, 'undo', 0)
  assert.equal(last().type, 'card', 'undo returns the card')
  desk.act(a, 'send', 1)
  await sleep(80)
  assert.equal(calls, 1)
  assert.match((shown.findLast((v) => v.type === 'notice') as NoticeView).text, /^√ Sent · \d\d:\d\d$/)
  await sleep(40)
  assert.equal(last().type, 'ambient')
  desk.act(a, 'send', 1)
  await sleep(60)
  assert.equal(calls, 1, 'a sent card is never sent again')

  const b = desk.add(newCard('B', 50), sending)
  const c = desk.add(newCard('C', 90), sending)
  assert.equal((last() as CardView).id, c, 'higher priority first')
  assert.deepEqual((last() as CardView).position, { i: 1, n: 2 })
  desk.act(c, 'later', 1)
  assert.equal((last() as CardView).id, b)
  desk.act(b, 'drop', 1)
  assert.deepEqual([last().type, (last() as AmbientView).waiting], ['ambient', 1], 'held cards count as waiting')
  // Edit by voice: new text and version; a tap on the stale version is refused, the fresh one works.
  const e = desk.add(newCard('E'), { kind: 'dev.log', payload: { to: 'sam', text: 'Hi Sam, here is the deck.' }, label: 'Sending to Sam' })
  desk.act(c, 'drop', 1) // clear the held card so E is on top
  assert.equal(desk.draftOf(e), 'Hi Sam, here is the deck.')
  assert.ok(desk.updateDraft(e, 'Deck attached, Sam.'))
  const edited = shown.at(-1) as CardView
  assert.deepEqual([edited.id, edited.version], [e, 2])
  assert.ok(edited.detail?.includes('"Deck attached, Sam."') && !edited.detail.includes('here is the deck'))
  desk.act(e, 'send', 1)
  assert.equal(shown.at(-1)!.type, 'card', 'stale version refused after an edit')
  desk.act(e, 'send', 2)
  assert.equal(shown.at(-1)!.type, 'undo')
  desk.stop()

  // A failed send goes back to pending and says so; the card stays.
  const db2 = openDb(':memory:')
  const shown2: View[] = []
  const failing = createDesk(db2, (v) => shown2.push(v), { holdMs: 10, noticeMs: 10, execute: async () => ({ ok: false, error: 'flood wait' }) })
  const f = failing.add(newCard('F'), sending)
  failing.act(f, 'send', 1)
  await sleep(40)
  assert.ok(shown2.some((v) => v.type === 'notice' && v.text.startsWith("! Couldn't send")))
  assert.equal((shown2.at(-1) as CardView).id, f, 'the card comes back for a retry')
  failing.stop()

  // Restart mid-send: the approval is marked unknown and never executed again.
  const db3 = openDb(':memory:')
  let calls3 = 0
  const first = createDesk(db3, () => {}, { execute: async () => (calls3++, { ok: true }) })
  const r = first.add(newCard('R'), sending)
  db3.prepare("UPDATE approvals SET status = 'executing' WHERE card_id = ?").run(r)
  first.stop()
  createDesk(db3, () => {}, { holdMs: 5, execute: async () => (calls3++, { ok: true }) }).stop()
  assert.equal((db3.prepare('SELECT status FROM approvals WHERE card_id = ?').get(r) as { status: string }).status, 'unknown')
  assert.equal(calls3, 0)
}

// Detections → cards: promise with a draft gets Send + approval; no draft, no Send; schedule and
// their promises never send. Duplicate keys survive name spacing/case.
{
  const base = { quote: "I'll send you the deck", speaker: 'self', who: 'Sam Okafor', what: 'deck', due: 'tonight', channel: 'telegram', action: 'Send Sam the deck', draft: 'Hi Sam, here is the deck.', confidence: 0.9 } as Detected
  const p = cardFor({ ...base, kind: 'self_promise' })
  assert.equal(p.card.head, 'YOU SAID · tonight')
  assert.equal(dueText('2026-12-04'), 'by Fri 4 Dec')
  assert.equal(dueText('by Friday'), 'by Friday')
  assert.equal(dueText('2026-11-30T00:00'), 'by Mon 30 Nov')
  assert.equal(dueText('Friday 2026-12-04'), 'by Fri 4 Dec')
  assert.equal(p.approval?.label, 'Sending to Sam')
  assert.deepEqual(p.card.actions.map((a) => a.id), ['send', 'edit', 'later', 'drop'])
  assert.ok((p.card.detail ?? '').startsWith('Telegram → Sam Okafor\n"Hi Sam'))
  const noDraft = cardFor({ ...base, kind: 'self_promise', draft: '' })
  assert.equal(noDraft.approval, undefined)
  assert.ok(!noDraft.card.actions.some((a) => a.id === 'send'))
  assert.equal(cardFor({ ...base, kind: 'schedule_request' }).card.kind, 'schedule')
  assert.equal(cardFor({ ...base, kind: 'their_promise' }).approval, undefined)
  assert.equal(keyOf({ ...base, kind: 'self_promise' }), keyOf({ ...base, kind: 'self_promise', who: 'SAM  Okafor' }))
  // Telegram routing: a unique chat → a real telegram.send to that peer; no match → no Send at all.
  const sam = { id: '42', display: 'Sam Okafor' }
  const routed = await routeTelegram(cardFor({ ...base, kind: 'self_promise' }), { ...base, kind: 'self_promise' }, async () => sam)
  assert.deepEqual([routed.approval?.kind, (routed.approval?.payload as { peerId: string }).peerId], ['telegram.send', '42'])
  const unknown = await routeTelegram(cardFor({ ...base, kind: 'self_promise' }), { ...base, kind: 'self_promise' }, async () => null)
  assert.equal(unknown.approval, undefined)
  assert.ok(!unknown.card.actions.some((a) => a.id === 'send'))
  const email = { ...base, kind: 'self_promise' as const, channel: 'email' as const }
  assert.equal((await routeTelegram(cardFor(email), email, async () => sam)).approval?.kind, 'dev.log', 'email promises are not rerouted')
  // Email routing: "by email" (or no channel) + one address → gmail.send; Telegram-bound or no address → unchanged.
  const mailed = await routeEmail(cardFor(email), email, async () => 'sam@acme.com')
  assert.deepEqual([mailed.approval?.kind, (mailed.approval?.payload as { to: string }).to], ['gmail.send', 'sam@acme.com'])
  assert.ok(mailed.card.detail?.startsWith('Email → Sam Okafor <sam@acme.com>'))
  assert.ok(mailed.card.actions.some((a) => a.id === 'send'))
  const tgBound = { ...base, kind: 'self_promise' as const }
  assert.equal((await routeEmail(cardFor(tgBound), tgBound, async () => 'sam@acme.com')).approval?.kind, 'dev.log', 'Telegram promises stay on Telegram')
  assert.equal((await routeEmail(cardFor(email), email, async () => null)).approval?.kind, 'dev.log')
  // A header injected through a contact or the model is refused before anything is sent.
  await assert.rejects(sendEmail(openDb(':memory:'), { to: 'sam@acme.com\r\nBcc: x@evil.com', subject: 's', text: 't' }), /one email address/)
}

// Scheduler: zoned time (incl. DST), planning around a clash, spoken lines, invite vs hold.
{
  const tz = 'Asia/Dubai'
  const at = (hhmm: string) => zonedToUtc(`2026-11-26T${hhmm}`, tz)
  assert.equal(new Date(at('12:00')).toISOString(), '2026-11-26T08:00:00.000Z', 'Dubai is UTC+4')
  assert.equal(localHHMM(at('15:40'), tz), '15:40')
  assert.equal(new Date(zonedToUtc('2026-03-29T12:00', 'Europe/London')).toISOString(), '2026-03-29T11:00:00.000Z', 'BST after the spring change')
  assert.equal(new Date(zonedToUtc('2026-03-28T12:00', 'Europe/London')).toISOString(), '2026-03-28T12:00:00.000Z', 'GMT before it')
  assert.deepEqual([sayTime('12:00'), sayTime('15:40'), sayTime('09:00')], ['noon', '3:40', '9 am'])

  const review = { start: at('11:30'), end: at('13:00'), title: 'Design review' }
  const standup = { start: at('13:00'), end: at('13:20'), title: 'Standup' }
  const asked = { start: at('12:00'), end: at('12:30') }
  const p = plan(asked, [review, standup], at('18:00'))
  assert.equal(p.free, false)
  assert.equal(p.conflict?.title, 'Design review')
  assert.equal(localHHMM(p.offer!.start, tz), '13:20', 'skips back-to-back blocks')
  assert.equal(plan({ start: at('16:00'), end: at('16:30') }, [review], at('18:00')).free, true)
  assert.equal(plan({ start: at('17:40'), end: at('18:10') }, [{ start: at('17:30'), end: at('18:00') }], at('18:00')).offer, undefined, 'no slot left that day')

  const c = scheduleCard(p, [review, standup], { tz, who: 'Sam Okafor', email: 'sam@acme.com', dayStart: at('09:00'), dayEnd: at('18:00'), title: 'Meeting with Sam Okafor' })
  assert.equal(c.action, 'Taken: Design review 11:30-13:00')
  assert.equal(c.say, "Noon's taken. 1:20?")
  assert.deepEqual(c.strip.busy, [['11:30', '13:00'], ['13:00', '13:20']])
  assert.equal(c.actions[0].label, 'Invite 13:20')
  assert.deepEqual([c.approval && c.approval.kind, c.approval && c.approval.payload.attendees], ['calendar.insert', ['sam@acme.com']])
  const hold = scheduleCard(p, [review], { tz, who: '', email: null, dayStart: at('09:00'), dayEnd: at('18:00'), title: 'Meeting' })
  assert.deepEqual([hold.actions[0].label, hold.approval && hold.approval.payload.attendees], ['Hold 13:20', []])
}

// Jobs: steps memoised, restart resumes after the last finished step, retries with backoff then fails,
// needs_input parks and resumes on an answer, cancel stops at the next step, step cap, result written once.
{
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn: () => boolean, ms = 5000) => { // generous: a busy machine once missed 2 s
    for (const t0 = Date.now(); !fn(); ) {
      if (Date.now() - t0 > ms) throw new Error('timed out waiting')
      await sleep(10)
    }
  }
  const db = openDb(':memory:')
  const calls: Record<string, number> = {}
  const count = (k: string) => (calls[k] = (calls[k] ?? 0) + 1)
  let hang = true
  let failures = 0
  const changes: string[] = []
  const runners = {
    ok: async (c: JobCtx) => {
      const a = await c.step('a', async () => (count('a'), 1))
      c.progress('halfway')
      const b = await c.step('b', async () => (count('b'), a + 1))
      return { summary: [`b=${b}`], url: 'https://doc' }
    },
    resumable: async (c: JobCtx) => {
      await c.step('one', async () => count('one'))
      await c.step('two', async () => {
        count('two')
        if (hang) await new Promise(() => {}) // the "crash": this attempt never finishes
      })
      return { summary: ['resumed'] }
    },
    flaky: async () => {
      failures++
      throw new Error('upstream 503')
    },
    asks: async (c: JobCtx) => {
      const which = await c.ask('which', 'Which Acme?', ['acme.com', 'acme.io'])
      return { summary: [`chose ${which}`] }
    },
    slow: async (c: JobCtx) => {
      for (let i = 0; i < 50; i++) await c.step(`s${i}`, async () => sleep(5))
      return { summary: ['never'] }
    },
  }
  const opts = { backoffMs: 5, onChange: (j: Job) => changes.push(`${j.title}:${j.status}`) }
  const first = createJobs(db, runners, opts)

  const ok = first.enqueue('ok', 'OK', {})
  await until(() => first.get(ok)?.status === 'done')
  assert.deepEqual(first.get(ok)!.result, { summary: ['b=2'], url: 'https://doc' })
  assert.equal(changes.filter((c) => c === 'OK:done').length, 1, 'terminal outcome announced once')

  const r = first.enqueue('resumable', 'R', {})
  await until(() => calls.two === 1)
  first.stop() // the server dies mid-step "two"
  hang = false
  const second = createJobs(db, runners, opts) // restart: "running" rows are resumed
  await until(() => second.get(r)?.status === 'done')
  assert.deepEqual([calls.one, calls.two], [1, 2], 'finished steps never run twice; the interrupted one reruns')

  const f = second.enqueue('flaky', 'F', {})
  await until(() => second.get(f)?.status === 'failed')
  assert.equal(failures, 3, 'retried up to maxAttempts')
  assert.equal(second.get(f)!.error, 'upstream 503')

  const q = second.enqueue('asks', 'Q', {})
  await until(() => second.get(q)?.status === 'needs_input')
  assert.deepEqual(second.get(q)!.question?.choices, ['acme.com', 'acme.io'])
  assert.ok(second.answer(q, 'acme.io'))
  await until(() => second.get(q)?.status === 'done')
  assert.deepEqual(second.get(q)!.result?.summary, ['chose acme.io'])
  assert.equal(second.answer(q, 'again'), false, 'answers only a waiting job')

  const s = second.enqueue('slow', 'S', {})
  await until(() => (second.get(s)?.steps ?? 0) >= 3)
  assert.ok(second.cancel(s))
  await sleep(60)
  assert.equal(second.get(s)!.status, 'cancelled', 'cancel sticks; the runner stops at its next step')
  const before = second.get(s)!.steps
  await sleep(40)
  assert.equal(second.get(s)!.steps, before, 'no steps after cancel')

  const capped = createJobs(openDb(':memory:'), runners, { ...opts, maxSteps: 4 })
  const c = capped.enqueue('slow', 'C', {})
  await until(() => capped.get(c)?.status === 'failed')
  assert.match(capped.get(c)!.error ?? '', /step cap/)
  second.stop()
  capped.stop()
}

// Speech → Quiet lens; 20 s (here 30 ms) of silence → back to the Glance.
{
  const db = openDb(':memory:')
  const shown: View[] = []
  const d = createDesk(db, (v) => shown.push(v), { quietMs: 30 })
  assert.equal((d.view() as AmbientView).quiet, false)
  d.heard()
  assert.equal((shown.at(-1) as AmbientView).quiet, true)
  await new Promise((r) => setTimeout(r, 120)) // refresh fires at quietMs + 50
  assert.equal((shown.at(-1) as AmbientView).quiet, false)
  d.stop()
}

// HTTP + WebSocket end to end.
{
  process.env.DEBUG_TOKEN = 'selfcheck'
  const db = openDb(':memory:')
  const { server, sessions } = createApp(db, { bot: false })
  await new Promise<void>((ok) => server.listen(0, ok))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const { pairId, code } = await (await fetch(`${base}/pair/start`, { method: 'POST' })).json()
  assert.equal((await (await fetch(`${base}/pair/status?pairId=${pairId}`)).json()).state, 'waiting')
  assert.equal((await fetch(`${base}/oauth/google/start`, { redirect: 'manual' })).status, 403, 'account setup needs a paired session')
  const confirm = await fetch(`${base}/pair/confirm`, { method: 'POST', body: JSON.stringify({ code }) })
  assert.equal(confirm.status, 200)
  const setupCookie = (confirm.headers.get('set-cookie') ?? '').split(';')[0]
  assert.match(setupCookie, /^kept_session=/)
  const st = await (await fetch(`${base}/api/status`, { headers: { cookie: setupCookie } })).json()
  assert.deepEqual([st.signedIn, Array.isArray(st.desk)], [true, true])
  assert.equal((await fetch(`${base}/api/status`)).status, 401, 'the dashboard needs the session')
  assert.equal((await fetch(`${base}/api/test-card`, { method: 'POST' })).status, 401)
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

// Routines: fire once on their day after their time (same-day catch-up), never instantly when created
// late, cap at 20 on, and switch off after ten failures in a row.
{
  const db = openDb(':memory:')
  const tz = 'Asia/Kolkata'
  const fired: string[] = []
  const r = createRoutines(db, { tz: () => tz, enqueue: (title) => (fired.push(title), 'j'), brief: () => {}, tickMs: 3_600_000 })
  const fri = (hhmm: string) => zonedToUtc(`2026-11-27T${hhmm}`, tz) // a Friday
  const weekly = r.add('Weekly update', 'draft my weekly update', ['Fri'], '16:00', fri('10:00'))
  assert.equal(weekly.lastRun, 0, 'created before its time: runs today')
  assert.ok(!due(weekly, fri('15:59'), tz) && due(weekly, fri('16:00'), tz) && due(weekly, fri('21:00'), tz))
  assert.ok(!due(weekly, zonedToUtc('2026-11-28T16:30', tz), tz), 'Saturday is not one of its days')
  await r.tick(fri('16:01'))
  await r.tick(fri('16:02'))
  assert.deepEqual(fired, ['Weekly update'], 'fires once a day')
  const late = r.add('Standup notes', 'x', ['Fri'], '09:00', fri('10:00'))
  assert.ok(!due(late, fri('10:01'), tz), 'created after its time: waits for the next matching day')
  assert.throws(() => r.add('Bad', 'x', [], '16:00'), /which days/)
  assert.throws(() => r.add('Bad', 'x', ['Fri'], '4 pm'), /which days/)
  for (let i = 0; i < 10; i++) r.outcome(weekly.id, false)
  assert.equal(r.list().find((x) => x.id === weekly.id)!.enabled, false, 'ten failures switch it off')
  r.toggle(weekly.id, true)
  assert.equal(r.list().find((x) => x.id === weekly.id)!.failures, 0, 'switching back on resets the count')
  for (let i = 0; i < 18; i++) r.add(`R${i}`, 'x', ['Mon'], '08:00')
  assert.throws(() => r.add('One too many', 'x', ['Mon'], '08:00'), /20 routines/)
  r.stop()
}

// Company facts read in brief order, and missing fields simply drop out.
{
  const line = factLine({ basic_info: { name: 'Acme', primary_domain: 'acme.com', year_founded: 2019 }, headcount: { total: 45, growth_percent: { yoy: 12.4 } }, funding: { total_investment_usd: 4_000_000, last_round_type: 'series_a', last_round_amount_usd: 3_000_000, last_fundraise_date: '2026-10-01' } })
  assert.equal(line, 'Acme (acme.com) · founded 2019 · 45 staff (+12% YoY) · raised $4M total · last round series a $3M (2026-10)')
  assert.equal(factLine({ basic_info: { name: 'Tiny', employee_count_range: '1-10' } }), 'Tiny () · 1-10 staff')
}

// Incoming messages: a reply draft becomes a Send approval to that exact chat / thread; no draft → no Send.
{
  const tgMsg = { chatId: '777', chatTitle: 'Work group', from: 'Priya', text: 'Can you share the pilot plan before standup?', isGroup: true }
  const withDraft = telegramCard(tgMsg, { gist: 'Wants the pilot plan', draft: 'Sharing it in ten minutes.' })
  assert.equal(withDraft.card.head, 'TELEGRAM · Priya in Work group')
  assert.deepEqual([withDraft.approval?.kind, (withDraft.approval?.payload as { peerId: string }).peerId], ['telegram.send', '777'])
  assert.ok(withDraft.card.detail?.includes('"Sharing it in ten minutes."'), 'the draft is quoted so Edit by voice can replace it')
  const fyi = telegramCard({ ...tgMsg, isGroup: false }, { gist: 'Says thanks', draft: '' })
  assert.equal(fyi.approval, undefined)
  assert.deepEqual(fyi.card.actions.map((a) => a.id), ['ok', 'drop'])
  const mail = { id: 'm1', threadId: 't1', from: 'Dana Ruiz <dana@acme.example>', replyTo: 'Dana Ruiz <dana@acme.example>', subject: 'DPA template', messageId: '<abc@mail>', snippet: 'Can you send the DPA?', when: 0 }
  const m = mailCard(mail, { gist: 'Needs the DPA template', draft: 'Attaching it today.' }, 1, 3)
  assert.equal(m.card.head, 'INBOX · Dana Ruiz')
  assert.deepEqual(m.card.actions.map((a) => a.id), ['send', 'edit', 'archive', 'later'])
  const p = m.approval?.payload as { to: string; subject: string; threadId: string; inReplyTo: string }
  assert.deepEqual([m.approval?.kind, p.to, p.subject, p.threadId, p.inReplyTo], ['gmail.send', 'dana@acme.example', 'Re: DPA template', 't1', '<abc@mail>'])
  assert.deepEqual(mailCard(mail, { gist: 'FYI', draft: '' }, 2, 3).card.actions.map((a) => a.id), ['archive', 'later'], 'nothing to reply → archive or later')
  const hdr = (o: Record<string, string>) => (n: string) => o[n] ?? ''
  assert.ok(isAutomated(hdr({ 'List-Unsubscribe': '<mailto:u@x.com>' })) && isAutomated(hdr({ From: 'LinkedIn <notifications-noreply@linkedin.com>' })) && isAutomated(hdr({ 'Auto-Submitted': 'auto-generated' })))
  assert.ok(!isAutomated(hdr({ From: 'Dana Ruiz <dana@acme.example>' })), 'a person is not automated')
  assert.equal(mailCard({ ...mail, subject: 'Re: DPA template' }, { gist: '', draft: 'ok' }, 1, 1).approval?.payload && (mailCard({ ...mail, subject: 'Re: DPA template' }, { gist: '', draft: 'ok' }, 1, 1).approval!.payload as { subject: string }).subject, 'Re: DPA template', 'no "Re: Re:"')
}

// Brief columns: the model's phrases are laid out here; unknown fields simply drop out.
{
  const cols = briefColumns({ who: 'Sam Okafor (Acme)', company: 'Raising $4M seed', status: '', youOwe: 'Pilot plan', theyOwe: '', last: 'Data room open', doc: 'Acme pilot notes' })
  assert.deepEqual(cols, { left: ['Sam Okafor (Acme)', 'Raising $4M seed'], right: ['You owe: Pilot plan', 'Last: Data room open', 'Notes: Acme pilot notes'] })
}

// The draft gate: plain short prose passes; leaked reasoning, markdown, lists and templates never do.
{
  assert.ok(plausibleMessage("I'll send the pilot plan by 9 am. Thanks for your patience!"))
  assert.ok(!plausibleMessage('1.  **Deconstruct the Request:**\n    *   Original message'), 'leaked reasoning')
  assert.ok(!plausibleMessage('Hi [Name], here is the deck'), 'template')
  assert.ok(!plausibleMessage(''), 'empty')
  assert.ok(!plausibleMessage('x'.repeat(600)), 'wall of text')
}

// Multi-user server: two people pair, each gets a private space; one can't see the other's cards; an
// unknown device is refused; a person's Notion token is checked and never falls back to the server's.
{
  process.env.KEPT_DATA_DIR = mkdtempSync(joinPath(tmpdir(), 'kept-multi-'))
  process.env.KEPT_MULTI = '1'
  const srv = startMulti(0)
  await new Promise((r) => srv.once('listening', r))
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  async function person() {
    const p = await (await fetch(`${base}/pair/start`, { method: 'POST' })).json()
    assert.match(p.pairId, /^[0-9a-f-]{36}\.[0-9a-f-]{36}$/)
    const c = await fetch(`${base}/pair/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: p.code }) })
    assert.equal(c.status, 200)
    const cookie = (c.headers.get('set-cookie') ?? '').split(';')[0]
    const s = await (await fetch(`${base}/pair/status?pairId=${encodeURIComponent(p.pairId)}`)).json()
    assert.equal(s.state, 'paired')
    return { cookie, device: s.deviceToken as string }
  }
  const a = await person()
  const b = await person()
  const status = async (cookie: string) => (await fetch(`${base}/api/status`, { headers: { cookie } })).json()
  assert.equal((await fetch(`${base}/api/test-card`, { method: 'POST', headers: { cookie: a.cookie } })).status, 200)
  assert.equal((await status(a.cookie)).desk.length, 1, 'A sees their card')
  assert.equal((await status(b.cookie)).desk.length, 0, "B doesn't see A's card")
  assert.equal((await status('')).signedIn, false, 'no cookie, no space')
  assert.equal((await status(a.cookie)).notion.configured, false, "the server's Notion token is never anyone's")
  assert.equal((await fetch(`${base}/api/notion/token`, { method: 'POST', headers: { cookie: a.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ token: 'not-a-token' }) })).status, 400)
  const closeCode = (token: string) => new Promise<number>((ok) => { const w = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${token}`); w.on('close', (c) => ok(c)); w.on('open', () => setTimeout(() => w.close(1000), 300)) })
  assert.equal(await closeCode('not-a-device'), CLOSE_UNPAIRED, 'an unknown device is refused')
  assert.equal(await closeCode(a.device), 1000, "A's glasses reach A's space")
  srv.close()
  delete process.env.KEPT_MULTI
}

// Signed-in tokens stay in their own space: Google's access token is cached per person, a Notion sign-in
// finishes only in the space that began it, and an expired Notion token is renewed once (rotating refresh).
{
  const realFetch = globalThis.fetch
  const publicUrl = process.env.KEPT_PUBLIC_URL
  process.env.KEPT_PUBLIC_URL = 'https://kept.example'
  const A = openDb(':memory:'), B = openDb(':memory:')
  putSecret(A, 'google.refresh', 'rA')
  putSecret(B, 'google.refresh', 'rB')
  const seen: string[] = []
  let notionCalls = 0
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const u = String(url), body = String(init.body ?? '')
    const reply = (status: number, j: object) => new Response(JSON.stringify(j), { status })
    if (u.includes('oauth2.googleapis.com/token')) return reply(200, { access_token: `tok-${new URLSearchParams(body).get('refresh_token')}`, expires_in: 3600 })
    if (u === 'https://www.googleapis.com/kept-selfcheck') return (seen.push(String((init.headers as any).authorization)), reply(200, {}))
    if (u.endsWith('/v1/oauth/token')) return reply(200, { access_token: 'n-new', refresh_token: 'nr-2', duplicated_template_id: 'starter' })
    if (u.includes('/v1/blocks/starter/children')) return reply(200, { results: [{ type: 'child_page', id: 'notes' }, { type: 'child_database', id: 'board', child_database: { title: 'Projects' } }] })
    if (u.includes('api.notion.com')) return ++notionCalls === 1 ? reply(401, { message: 'expired' }) : reply(200, { ok: (init.headers as any).authorization })
    return realFetch(url, init)
  }) as typeof fetch
  try {
    await gfetch(A, 'https://www.googleapis.com/kept-selfcheck')
    await gfetch(B, 'https://www.googleapis.com/kept-selfcheck')
    assert.deepEqual(seen, ['Bearer tok-rA', 'Bearer tok-rB'], "B never uses A's Google token")
    process.env.NOTION_CLIENT_ID = 'id'
    process.env.NOTION_CLIENT_SECRET = 'secret'
    const state = new URL(notionAuthUrl(A)).searchParams.get('state')!
    await assert.rejects(finishNotion(B, 'code', state), /state/, "A's Notion sign-in cannot land in B")
    await finishNotion(A, 'code', new URL(notionAuthUrl(A)).searchParams.get('state')!)
    assert.equal(getSetting(A, 'notion.projectsDb'), 'board', 'a copied starter: its board is used at once')
    putSecret(A, 'notion.token', 'n-old')
    putSecret(A, 'notion.refresh', 'nr-1')
    assert.deepEqual(await notionApi('users/me', undefined, undefined, A), { ok: 'Bearer n-new' }, 'an expired Notion token is renewed and retried')
    assert.equal(getSecret(A, 'notion.refresh'), 'nr-2', 'the rotated refresh token is kept')
  } finally {
    globalThis.fetch = realFetch
    delete process.env.NOTION_CLIENT_ID
    delete process.env.NOTION_CLIENT_SECRET
    if (publicUrl === undefined) delete process.env.KEPT_PUBLIC_URL
    else process.env.KEPT_PUBLIC_URL = publicUrl
  }
}

// The dashboard's script must parse: one stray apostrophe once left the pairing page dead for everyone.
new Function(/<script>([\s\S]*)<\/script>/.exec(readFileSync(new URL('../web/pair.html', import.meta.url), 'utf8'))![1])

console.log('server selfcheck: ok')
