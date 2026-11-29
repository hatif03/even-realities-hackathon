// Records the demo story against the live stack: the Kept server (dev routes), the Even Hub simulator
// (real taps through its automation API) and the real services. Every distinct lens frame is saved with
// its timestamp, and what happened around it (speech, messages, answers) is logged for the video's
// context panel. Run with the server in demo mode:
//   KEPT_DEMO_PEER=me KEPT_INBOX_QUERY="from:acme.example is:unread" (sends go to Saved Messages)
// after `npm run demo:seed -- --meeting-in=10` and `npm run notion:seed` in kept/server.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const SERVER = 'http://localhost:8787'
const SIM = 'http://localhost:9898'
const OUT = new URL('./capture/', import.meta.url)
const auth = { authorization: `Bearer ${process.env.DEBUG_TOKEN}`, 'content-type': 'application/json' }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const dev = async (method: string, path: string, body?: object): Promise<any> => {
  const r = await fetch(`${SERVER}${path}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined })
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}`)
  return r.json()
}
const sim = (action: string) => fetch(`${SIM}/api/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
const lens = async () => (await dev('GET', '/dev/view')).views[0] ?? null
async function until<T>(label: string, fn: () => Promise<T | null | undefined | false>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn().catch(() => null)
    if (v) return v
    await sleep(250)
  }
  throw new Error(`timed out: ${label}`)
}
async function press(label: string) {
  await sleep(1100) // the server switches views before the lens has drawn them
  const v = await lens()
  const labels: string[] = v?.type === 'undo' ? ['Undo'] : (v?.actions ?? []).map((a: { label: string }) => a.label)
  const i = labels.indexOf(label)
  if (i < 0) throw new Error(`no "${label}" on ${v?.type} (${labels.join(', ')})`)
  for (let k = 0; k < i; k++) await sim('down'), await sleep(350)
  await sim('click')
}

// ── Capture: poll the glasses framebuffer, keep frames that changed ─────────────
type Scene = { name: string; t0: number; frames: { file: string; t: number }[]; events: ({ t: number; type: string } & Record<string, unknown>)[] }
let scene: Scene | null = null
let capturing = false
async function captureLoop() {
  let last = ''
  while (capturing) {
    const s = scene
    const png = Buffer.from(await (await fetch(`${SIM}/api/screenshot/glasses`)).arrayBuffer())
    const hash = createHash('sha1').update(png).digest('hex')
    if (s && hash !== last) {
      last = hash
      const file = `${s.name}/${String(s.frames.length).padStart(4, '0')}.png`
      writeFileSync(new URL(file, OUT), png)
      s.frames.push({ file, t: Date.now() - s.t0 })
    }
    await sleep(80)
  }
}
const scenes: Scene[] = []
async function record(name: string, fn: (log: (type: string, data?: object) => void) => Promise<void>) {
  if (only.length && !only.includes(name)) return
  mkdirSync(new URL(`${name}/`, OUT), { recursive: true })
  const s: Scene = { name, t0: Date.now(), frames: [], events: [] }
  scene = s
  const log = (type: string, data: object = {}) => s.events.push({ t: Date.now() - s.t0, type, ...data })
  try {
    await fn(log)
  } catch (err) {
    console.log(`  ! ${name}: ${(err as Error).message}`)
    log('error', { message: (err as Error).message })
  }
  await sleep(1200)
  log('end')
  scenes.push(s)
  console.log(`${name}: ${s.frames.length} frames, ${s.events.length} events, ${((Date.now() - s.t0) / 1000).toFixed(1)} s`)
}
const clearDesk = async () => {
  for (const c of (await dev('GET', '/dev/status')).desk) if (c.status === 'pending' || c.status === 'held') await dev('POST', '/dev/drop', { cardId: c.id })
}
const answer = (match: (v: any) => boolean) => until('answer', async () => { const v = await lens(); return v?.type === 'answer' && v.answer !== 'Thinking…' && match(v) ? v : null })
const card = (match: (v: any) => boolean, ms = 60_000) => until('card', async () => { const v = await lens(); return v?.type === 'card' && match(v) ? v : null }, ms)

// ── The story ───────────────────────────────────────────────────────────────
// `npm run record -- ask inbox` re-takes only those chapters and keeps the rest of the story.
const only = process.argv.slice(2)
const kept: Scene[] = only.length ? (JSON.parse(readFileSync(new URL('story.json', OUT), 'utf8')) as Scene[]) : []
if (!only.length) rmSync(OUT, { recursive: true, force: true })
for (const n of only) rmSync(new URL(`${n}/`, OUT), { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
if (!(await dev('GET', '/dev/status')).glasses.connected) throw new Error('no lens connected')
await clearDesk()
await until('ambient', async () => (await lens())?.type === 'ambient', 20_000)
capturing = true
const loop = captureLoop()

await record('brief', async (log) => {
  await sleep(2500)
  await dev('POST', '/dev/routine', { tick: true })
  const c = await card((v) => v.kind === 'brief', 30_000)
  log('calendar', { title: 'Acme pilot · Sam Okafor', note: c.action })
  await sleep(2500)
  await press('Show brief')
  const p = await until('panel', async () => { const v = await lens(); return v?.type === 'panel' && !/preparing/.test(v.head) ? v : null }, 90_000)
  log('sources', { foot: p.foot })
  await sleep(5000)
  await press('Got it')
})

await record('meeting', async (log) => {
  await sleep(1500)
  const lines: [string, string, string][] = [
    ['other', 'Sam', "So we're aligned on the pilot. What do you need from us?"],
    ['self', 'You', "I'll send you the pilot plan and the one-pager by Friday."],
    ['other', 'Sam', 'Perfect. Could we also grab 30 minutes tomorrow at 3 to go through the numbers?'],
  ]
  for (const [role, who, text] of lines) {
    log('say', { who, text })
    await dev('POST', '/dev/say', { text, role })
    await sleep(3200)
  }
  await card((v) => v.kind === 'schedule', 60_000)
  log('detected', { what: 'schedule' })
  await sleep(4000)
})

await record('send', async (log) => {
  await press('Later') // the schedule card waits on the desk
  const c = await card((v) => v.kind === 'promise' && v.actions.some((a: { id: string }) => a.id === 'send'), 30_000)
  log('card', { action: c.action, detail: c.detail })
  await sleep(2500)
  await press('Send')
  await until('sent', async () => (await lens())?.type === 'notice', 10_000)
  const draft = /"(.+)"/s.exec(c.detail ?? '')?.[1] ?? ''
  log('telegram-out', { to: 'Sam Okafor', text: draft })
  await sleep(3000)
})

await record('ask', async (log) => {
  await clearDesk()
  await sleep(1200)
  const q = "What's blocking the consent review?"
  log('voice', { text: q })
  await dev('POST', '/dev/ask', { question: q })
  const a = await answer(() => true)
  log('answer', { text: a.answer, source: a.source })
  await sleep(4500)
  await press('Got it')
})

await record('incoming', async (log) => {
  await clearDesk()
  await sleep(1200)
  const text = 'Can you share the pilot plan before standup tomorrow? Want to walk the team through it.'
  log('telegram-in', { from: 'Priya', text })
  await dev('POST', '/dev/incoming', { chatId: 'me', chatTitle: 'Priya (demo: Saved Messages)', from: 'Priya', text })
  const c = await card((v) => v.kind === 'reply')
  await sleep(3500)
  const instruction = "Make it warmer and say I'll send it by 9 am"
  log('voice', { text: instruction })
  await dev('POST', '/dev/ask', { cardId: c.id, instruction })
  const edited = await card((v) => v.id === c.id && v.detail !== c.detail)
  await sleep(3000)
  await press('Send reply')
  await until('sent', async () => (await lens())?.type === 'notice', 10_000)
  log('telegram-out', { to: 'Priya', text: /"(.+)"/s.exec(edited.detail ?? '')?.[1] ?? '' })
  await sleep(2500)
})

await record('inbox', async (log) => {
  await clearDesk()
  await sleep(1000)
  log('voice', { text: 'Clear my inbox' })
  await dev('POST', '/dev/ask', { question: 'Clear my inbox' })
  const a = await answer((v) => v.source?.startsWith('GMAIL'))
  log('answer', { text: a.answer })
  await sleep(2500)
  await press('Got it')
  const first = await card((v) => v.head.startsWith('INBOX'), 15_000)
  log('mail', { from: first.head.replace('INBOX · ', ''), subject: first.action })
  await sleep(2500)
  await press('Archive')
  const second = await card((v) => v.head.startsWith('INBOX') && v.id !== first.id, 15_000)
  log('mail', { from: second.head.replace('INBOX · ', ''), subject: second.action })
  await sleep(3500)
  await press(second.actions.some((x: { id: string }) => x.id === 'send') ? 'Send reply' : 'Later')
  await sleep(6500)
  const third = await lens()
  if (third?.type === 'card') log('mail', { from: third.head.replace('INBOX · ', ''), subject: third.action })
  await sleep(2500)
})

await record('work', async (log) => {
  await clearDesk()
  await sleep(1000)
  const q = 'Draft my November investor update from my projects and the Acme pilot notes'
  log('voice', { text: q })
  await dev('POST', '/dev/ask', { question: q })
  await answer((v) => v.source?.startsWith('JOB'))
  await sleep(2500)
  await press('Got it')
  await sleep(800)
  log('voice', { text: 'How are my projects doing?' })
  await dev('POST', '/dev/panel', { kind: 'status' })
  await until('status', async () => { const v = await lens(); return v?.type === 'panel' && /Projects/.test(v.head) ? v : null }, 30_000)
  log('notion', { db: 'Projects' })
  await sleep(4500)
  await press('Got it')
  const r = 'Every Friday at 4 pm, draft my weekly update from Notion and this week’s threads'
  log('voice', { text: r })
  await dev('POST', '/dev/ask', { question: r })
  await answer((v) => v.source?.startsWith('ROUTINE'))
  await sleep(3500)
  await press('Got it')
  const done = await card((v) => v.kind === 'job' && v.head.startsWith('DONE'), 120_000)
  const job = (await dev('GET', '/dev/status')).jobs.find((j: { status: string }) => j.status === 'done')
  log('drive', { title: done.head.replace('DONE · ', ''), url: job?.url ?? '' })
  await sleep(4000)
  const routine = (await dev('GET', '/dev/status')).routines.at(-1)
  if (routine) await dev('POST', '/dev/routine', { remove: routine.id }) // a recording: don't leave it running
})

await record('telegram', async (log) => {
  for (const text of ["What's blocked on my projects?", 'Add a task: send Dana the DPA template by Wednesday']) {
    const r = await dev('POST', '/dev/bot', { text })
    log('bot', { text, reply: r.text, source: r.source })
  }
  await clearDesk()
})

capturing = false
await loop
const order = ['brief', 'meeting', 'send', 'ask', 'incoming', 'inbox', 'work', 'telegram']
const merged = order.map((n) => scenes.find((s) => s.name === n) ?? kept.find((s) => s.name === n)).filter(Boolean)
writeFileSync(new URL('story.json', OUT), JSON.stringify(merged, null, 1))
console.log('saved demo/capture/story.json')
