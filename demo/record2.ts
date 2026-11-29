// Records the demo story on the live stack, with real app screens beside the lens. One Acme-pilot day,
// one chapter per voiceover line (see SCRIPT.md). The lens is the simulator's real framebuffer (every
// distinct frame, timestamped). The apps are the recording Chrome (signed in by a person): Calendar, Gmail,
// Notion, Telegram Web, Google Docs and the Kept dashboard, captured at the moments they change.
// Run the server with KEPT_DEMO_PEER="Acme pilot" (sends land in that chat, never a real person), after
// `npm run demo:seed -- --meeting-in=12` and `npm run notion:seed`; restart it before each full take.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, open, page, snap, type App } from './apps.ts'

const SERVER = 'http://localhost:8787'
const SIM = 'http://localhost:9898'
const OUT = new URL('./capture2/', import.meta.url)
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
  await sleep(1100)
  const v = await lens()
  const labels: string[] = v?.type === 'undo' ? ['Undo'] : (v?.actions ?? []).map((a: { label: string }) => a.label)
  const i = labels.indexOf(label)
  if (i < 0) throw new Error(`no "${label}" on ${v?.type} (${labels.join(', ')})`)
  for (let k = 0; k < i; k++) await sim('down'), await sleep(350)
  await sim('click')
}
const answer = (match: (v: any) => boolean) => until('answer', async () => { const v = await lens(); return v?.type === 'answer' && v.answer !== 'Thinking…' && match(v) ? v : null })
const card = (match: (v: any) => boolean, ms = 60_000) => until('card', async () => { const v = await lens(); return v?.type === 'card' && match(v) ? v : null }, ms)
const clearDesk = async () => {
  for (const c of (await dev('GET', '/dev/status')).desk) if (c.status === 'pending' || c.status === 'held') await dev('POST', '/dev/drop', { cardId: c.id })
}

// ── App views: only demo content is ever in frame ────────────────────────────
const NOTION_PROJECTS = 'https://www.notion.so/426a75a1842281d5ac10ca516d16c636'
const NOTION_NOTES = 'https://www.notion.so/426a75a18422814593d3c213766cb91a'
const TG_GROUP = 'https://web.telegram.org/k/#-5967832034'
const TG_BOT = 'https://web.telegram.org/k/#@kept_glasses_bot'
type Clip = { x: number; y: number; width: number; height: number }
const VIEW: Record<App, { w: number; h: number; clip?: Clip }> = {
  gmail: { w: 1200, h: 720, clip: { x: 256, y: 60, width: 944, height: 520 } },
  calendar: { w: 1200, h: 760, clip: { x: 256, y: 60, width: 790, height: 690 } },
  notion: { w: 1700, h: 760, clip: { x: 300, y: 40, width: 1340, height: 560 } },
  docs: { w: 1200, h: 800, clip: { x: 0, y: 110, width: 1200, height: 690 } },
  telegram: { w: 560, h: 820 },
  bot: { w: 560, h: 640 }, // short, so only the latest exchange is in frame
  dashboard: { w: 1100, h: 900 },
}
async function show(app: App, url: string, prep?: () => Promise<void>) {
  await open(app, { url, w: VIEW[app].w, h: VIEW[app].h })
  const p = page(app)
  await sleep(3500)
  for (const t of ['No thanks', 'Got it', 'Dismiss']) { const b = p.getByRole('button', { name: t }); if (await b.count()) await b.first().click().catch(() => {}) }
  if (prep) await prep()
}
let shotN = 0
async function appShot(app: App, log: (type: string, data?: object) => void, caption = '') {
  const p = page(app)
  await p.bringToFront()
  await sleep(500)
  const png = await p.screenshot({ type: 'png', timeout: 15_000, clip: VIEW[app].clip })
  const file = `apps/${String(shotN++).padStart(3, '0')}-${app}.png`
  writeFileSync(new URL(file, OUT), png)
  log('app', { app, file, caption })
}

// ── Lens capture: every distinct simulator frame ─────────────────────────────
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
const only = process.argv.slice(2)
const kept: Scene[] = only.length ? (JSON.parse(readFileSync(new URL('story.json', OUT), 'utf8')) as Scene[]) : []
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
  console.log(`${name}: ${s.frames.length} frames, ${s.events.filter((e) => e.type === 'app').length} app shots, ${((Date.now() - s.t0) / 1000).toFixed(1)} s`)
}

// ── Setup ────────────────────────────────────────────────────────────────────
if (!only.length) rmSync(OUT, { recursive: true, force: true })
for (const n of only) rmSync(new URL(`${n}/`, OUT), { recursive: true, force: true })
mkdirSync(new URL('apps/', OUT), { recursive: true })
shotN = Date.now() % 1000 // unique names when re-taking single chapters
if (!(await dev('GET', '/dev/status')).glasses.connected) throw new Error('no lens connected')
await connect()
await clearDesk()
await until('ambient', async () => (await lens())?.type === 'ambient', 20_000)
capturing = true
const loop = captureLoop()

// ── The story ────────────────────────────────────────────────────────────────
await record('brief', async (log) => {
  await show('calendar', 'https://calendar.google.com/calendar/u/0/r/day')
  await appShot('calendar', log, 'Google Calendar')
  await dev('POST', '/dev/routine', { tick: true })
  await card((v) => v.kind === 'brief', 30_000)
  await sleep(2000)
  await press('Show brief')
  await until('panel', async () => { const v = await lens(); return v?.type === 'panel' && !/preparing/.test(v.head) ? v : null }, 90_000)
  await show('notion', NOTION_NOTES)
  await appShot('notion', log, 'Notion · Acme pilot notes')
  await show('gmail', 'https://mail.google.com/mail/u/0/#search/from%3Asam%40acme.example')
  await appShot('gmail', log, 'Gmail · thread with Sam')
  await sleep(1500)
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
  await sleep(4000)
})

await record('send', async (log) => {
  await show('calendar', 'https://calendar.google.com/calendar/u/0/r/week')
  await appShot('calendar', log, 'Google Calendar · this week')
  const sched = await lens()
  if (sched?.kind === 'schedule' && sched.actions.some((a: { id: string }) => a.id === 'send')) {
    const hold = sched.actions.find((a: { id: string }) => a.id === 'send').label
    await press(hold)
    await until('held', async () => (await lens())?.type === 'notice', 12_000)
    const day = /THEY ASKED · (\w+)/.exec(sched.head)?.[1]
    await show('calendar', 'https://calendar.google.com/calendar/u/0/r/week', async () => { await page('calendar').reload(); await sleep(3500) })
    await appShot('calendar', log, `Google Calendar · ${day ?? ''} 15:00 held`)
  } else await press('Later')
  const c = await card((v) => v.kind === 'promise' && v.actions.some((a: { id: string }) => a.id === 'send'), 30_000)
  await show('telegram', TG_GROUP)
  await appShot('telegram', log, 'Telegram · Acme pilot')
  await press('Send')
  await until('sent', async () => (await lens())?.type === 'notice', 12_000)
  await show('telegram', TG_GROUP)
  await sleep(1500)
  await appShot('telegram', log, 'Telegram · sent as you')
  log('card', { action: c.action })
  await sleep(1500)
})

await record('ask', async (log) => {
  await clearDesk()
  await sleep(1000)
  const q = "What's blocking the consent review?"
  log('voice', { text: q })
  await dev('POST', '/dev/ask', { question: q })
  const a = await answer(() => true)
  log('answer', { text: a.answer, source: a.source })
  await show('notion', NOTION_PROJECTS)
  await appShot('notion', log, 'Notion · Projects')
  await sleep(2000)
  await press('Got it')
})

await record('incoming', async (log) => {
  await clearDesk()
  await sleep(1000)
  const text = 'Can you share the pilot plan before standup tomorrow? Want to walk the team through it.'
  await show('telegram', TG_GROUP)
  await appShot('telegram', log, 'Telegram · Acme pilot')
  log('telegram-in', { from: 'Priya', text })
  const group = '-1005967832034' // the "Acme pilot" group made for the recording
  await dev('POST', '/dev/incoming', { chatId: group, chatTitle: 'Acme pilot', from: 'Priya', text, isGroup: true })
  const c = await card((v) => v.kind === 'reply')
  await sleep(3000)
  const instruction = "Make it warmer and say I'll send it by 9 am"
  log('voice', { text: instruction })
  await dev('POST', '/dev/ask', { cardId: c.id, instruction })
  await card((v) => v.id === c.id && v.detail !== c.detail)
  await sleep(2500)
  await press('Send reply')
  await until('sent', async () => (await lens())?.type === 'notice', 12_000)
  await show('telegram', TG_GROUP)
  await sleep(1500)
  await appShot('telegram', log, 'Telegram · reply sent')
})

await record('inbox', async (log) => {
  await clearDesk()
  await show('gmail', 'https://mail.google.com/mail/u/0/#search/from%3Aacme.example')
  await appShot('gmail', log, 'Gmail · unread')
  log('voice', { text: 'Clear my inbox' })
  await dev('POST', '/dev/ask', { question: 'Clear my inbox' })
  await answer((v) => v.source?.startsWith('GMAIL'))
  await sleep(1500)
  await press('Got it')
  const first = await card((v) => v.head.startsWith('INBOX'), 15_000)
  await sleep(2000)
  await press(first.actions.some((x: { id: string }) => x.id === 'archive') && !first.actions.some((x: { id: string }) => x.id === 'send') ? 'Archive' : 'Later')
  const second = await card((v) => v.head.startsWith('INBOX') && v.id !== first.id, 15_000)
  await sleep(2500)
  if (second.actions.some((x: { id: string }) => x.id === 'send')) {
    await press('Send reply')
    await until('sent', async () => (await lens())?.type === 'notice', 12_000)
  }
  await sleep(2500)
  const who = second.head.replace('INBOX · ', '').split(' ')[0].toLowerCase()
  await show('gmail', `https://mail.google.com/mail/u/0/#search/from%3A${who}%40acme.example`)
  const row = page('gmail').locator('tr.zA').first()
  if (await row.count()) await row.click().catch(() => {})
  await sleep(3000)
  await appShot('gmail', log, 'Gmail · reply in the thread')
})

await record('task', async (log) => {
  await clearDesk()
  await sleep(800)
  const q = 'Add a task: send Dana the DPA template by Wednesday'
  log('voice', { text: q })
  await dev('POST', '/dev/ask', { question: q })
  await answer((v) => v.source?.startsWith('NOTION'))
  await sleep(1500)
  await press('Got it')
  const c = await card((v) => v.head.startsWith('ADD TASK'), 15_000)
  await sleep(1500)
  await press('Add')
  await until('added', async () => (await dev('GET', '/dev/status')).desk.find((x: any) => x.id === c.id)?.approval === 'sent', 20_000)
  await show('notion', NOTION_PROJECTS, async () => { await page('notion').reload().catch(() => {}); await sleep(3500) })
  await appShot('notion', log, 'Notion · new task')
})

await record('work', async (log) => {
  await clearDesk()
  await sleep(800)
  const q = 'Draft my November investor update from my projects and the Acme pilot notes'
  log('voice', { text: q })
  await dev('POST', '/dev/ask', { question: q })
  await answer((v) => v.source?.startsWith('JOB'))
  await sleep(2000)
  await press('Got it')
  await sleep(600)
  log('voice', { text: 'How are my projects doing?' })
  await dev('POST', '/dev/panel', { kind: 'status' })
  await until('status', async () => { const v = await lens(); return v?.type === 'panel' && /Projects/.test(v.head) ? v : null }, 30_000)
  await sleep(4000)
  await press('Got it')
  const done = await card((v) => v.kind === 'job' && v.head.startsWith('DONE'), 150_000)
  const job = (await dev('GET', '/dev/status')).jobs.find((j: { status: string }) => j.status === 'done')
  if (job?.url) {
    await show('docs', job.url)
    await sleep(2500)
    await appShot('docs', log, 'Google Docs · in Drive /Kept')
  }
  log('drive', { title: done.head.replace('DONE · ', '') })
  await sleep(1500)
})

await record('routine', async (log) => {
  await clearDesk()
  await sleep(800)
  const r = 'Every Friday at 4 pm, draft my weekly update from Notion and this week’s threads'
  log('voice', { text: r })
  await dev('POST', '/dev/ask', { question: r })
  await answer((v) => v.source?.startsWith('ROUTINE'))
  await show('dashboard', 'http://localhost:8787/', async () => { await page('dashboard').reload(); await sleep(2500); await page('dashboard').locator('#routinesWrap').scrollIntoViewIfNeeded().catch(() => {}) })
  await appShot('dashboard', log, 'Kept dashboard · routines')
  await sleep(1500)
  await press('Got it')
  const routine = (await dev('GET', '/dev/status')).routines.at(-1)
  if (routine) await dev('POST', '/dev/routine', { remove: routine.id }) // a recording: don't leave it running
})

await record('telegram', async (log) => {
  await clearDesk()
  await show('bot', TG_BOT)
  const tg = page('bot')
  const say = async (text: string) => {
    const input = tg.locator('.input-message-input[contenteditable="true"]').last()
    await input.click()
    await input.pressSequentially(text, { delay: 25 })
    await tg.keyboard.press('Enter')
  }
  await say("What's blocked on my projects?")
  await sleep(9000)
  await appShot('bot', log, 'Telegram · @KeptBot')
  await say('Add a task: share the pilot FAQ with Priya by Friday')
  await sleep(9000)
  await appShot('bot', log, 'Telegram · approve with a tap')
  const send = tg.locator('.reply-markup-button', { hasText: /^Send$/ }).last()
  if (await send.count()) {
    await send.click()
    await sleep(7500)
    await appShot('bot', log, 'Telegram · sent')
  }
})

capturing = false
await loop
const order = ['brief', 'meeting', 'send', 'ask', 'incoming', 'inbox', 'task', 'work', 'routine', 'telegram']
const merged = order.map((n) => scenes.find((s) => s.name === n) ?? kept.find((s) => s.name === n)).filter(Boolean)
writeFileSync(new URL('story.json', OUT), JSON.stringify(merged, null, 1))
console.log('saved demo/capture2/story.json')
process.exit(0)
