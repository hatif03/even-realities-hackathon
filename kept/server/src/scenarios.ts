// `npm run scenarios`: end-to-end runs against the real stack: the server (dev routes), the Even Hub
// simulator (automation API on :9898, real taps) and the live services. Each scenario asserts on what
// the lens actually shows and saves a glasses screenshot; the report lands in docs/hackathon/test/.
// Nothing here sends to another person: every approval it taps goes to dev.log, every detected card
// that would message someone is dropped.
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { notionApi, projectsDb } from './notion.ts'
import { openDb } from './db.ts'

const SERVER = process.env.KEPT_SERVER ?? 'http://localhost:8787'
const SIM = process.env.KEPT_SIM ?? 'http://localhost:9898'
const OUT = fileURLToPath(new URL('../../../docs/hackathon/test/', import.meta.url))
const SHOTS = `${OUT}scenarios/`
const auth = { authorization: `Bearer ${process.env.DEBUG_TOKEN}`, 'content-type': 'application/json' }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function dev(method: string, path: string, body?: object): Promise<any> {
  const r = await fetch(`${SERVER}${path}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined })
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}`)
  return r.json()
}
const sim = (action: string) => fetch(`${SIM}/api/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
const lens = async () => (await dev('GET', '/dev/view')).views[0] ?? null
const status = () => dev('GET', '/dev/status')

async function until<T>(label: string, fn: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms
  let last: unknown
  while (Date.now() < end) {
    try {
      const v = await fn()
      if (v) return v
    } catch (err) {
      last = err
    }
    await sleep(300)
  }
  throw new Error(`timed out: ${label}${last ? ` (${(last as Error).message})` : ''}`)
}

const shots: string[] = []
async function shot(name: string) {
  await sleep(700) // let the renderer paint (text upgrades are throttled to 4 Hz, images go one at a time)
  const png = Buffer.from(await (await fetch(`${SIM}/api/screenshot/glasses`)).arrayBuffer())
  writeFileSync(`${SHOTS}${name}.png`, png)
  shots.push(name)
}

// Tap an action by its label: down to it, then click (the list's selection starts at the first row).
// The server switches views before the lens has drawn them, so wait for the paint before navigating.
async function press(label: string) {
  await sleep(1200)
  const v = await lens()
  const labels: string[] = v?.type === 'undo' ? ['Undo'] : (v?.actions ?? []).map((a: { label: string }) => a.label) // the undo bar draws its one action itself
  const i = labels.indexOf(label)
  if (i < 0) throw new Error(`no "${label}" on the ${v?.type} screen (${labels.join(', ')})`)
  for (let k = 0; k < i; k++) await sim('down'), await sleep(350)
  await sim('click')
}

type Result = { name: string; ok: boolean; ms: number; note: string; shots: string[] }
const results: Result[] = []
async function scenario(name: string, fn: () => Promise<string>) {
  const t = Date.now()
  const before = shots.length
  try {
    const note = await fn()
    results.push({ name, ok: true, ms: Date.now() - t, note, shots: shots.slice(before) })
    console.log(`PASS  ${name} (${Date.now() - t} ms) ${note}`)
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - t, note: (err as Error).message, shots: shots.slice(before) })
    console.log(`FAIL  ${name}: ${(err as Error).message}`)
  }
  // Leave the lens clean for the next one. Cards made during the run are dropped through the server,
  // never by tapping; an answer or panel has a single action (Done / Got it), so a tap is safe there.
  for (let k = 0; k < 5; k++) {
    const v = await lens().catch(() => null)
    if (v?.type === 'card' && (await deskCard(v.id))?.at >= runStart) await dev('POST', '/dev/drop', { cardId: v.id })
    else if ((v?.type === 'answer' || v?.type === 'panel') && v.actions.length === 1) await sleep(1200), await sim('click')
    else if (v?.type === 'undo' || v?.type === 'notice') await sleep(2500)
    else break
    await sleep(800)
  }
}
const runStart = Date.now()

const card = (action: string, detail: string, extra: object = {}) => ({
  card: { kind: 'promise', head: 'YOU OWE · Sam (test)', action, detail, actions: [{ id: 'send', label: 'Send' }, { id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }], flags: [], priority: 99, ...extra },
  approval: { kind: 'dev.log', payload: { to: 'sam', text: detail }, label: 'Sending to Sam (test)' },
})
const deskCard = async (id: string) => (await status()).desk.find((c: { id: string }) => c.id === id)
const newestCard = async (since: number, kind?: string) => {
  const v = await lens()
  return v?.type === 'card' && (!kind || v.kind === kind) && (await deskCard(v.id))?.at >= since ? v : null
}

async function main() {
  if (!process.env.DEBUG_TOKEN) throw new Error('DEBUG_TOKEN is not set (run with --env-file=../.env)')
  mkdirSync(SHOTS, { recursive: true })
  await until('simulator', async () => (await fetch(`${SIM}/api/ping`)).ok, 10_000)

  await scenario('Pair and connect', async () => {
    // Confirm whatever code the lens shows, as a person would on /pair (no-op if already paired).
    await until('glasses connected', async () => (await status()).glasses.connected || ((await dev('POST', '/dev/pair')), false), 40_000)
    const v = await until('a first view', lens, 10_000)
    await shot('01-home')
    return `lens on ${v.type}`
  })
  // No lens, no run: with the glasses off every test card would go to Telegram as a real popup.
  if (!(await status()).glasses.connected) {
    console.log('Stopping: no glasses connected. Open the simulator (npm run simulate in kept/glasses) and run again.')
    process.exit(1)
  }
  const waiting = (await status()).desk.filter((c: { status: string; at: number }) => c.status === 'pending' && c.at < runStart)
  if (waiting.length) console.log(`Note: ${waiting.length} card(s) were already waiting; they stay, so the ambient scenarios may see them.`)

  await scenario('Approve a send: card → Send → 5 s undo → SENT, exactly once', async () => {
    const { id } = await dev('POST', '/dev/card', card('Send Sam the deck', 'Telegram → Sam\n"Here is the deck. Talk Thursday?"'))
    await until('card on the lens', async () => (await lens())?.id === id)
    await shot('02-card')
    await press('Send')
    await until('undo screen', async () => (await lens())?.type === 'undo', 5_000)
    await shot('03-undo')
    await until('SENT notice', async () => (await lens())?.type === 'notice', 9_000)
    await shot('04-sent')
    const c = await until('card done', async () => ((await deskCard(id))?.approval === 'sent' ? deskCard(id) : null), 5_000)
    return `card ${c.status}, approval ${c.approval}`
  })

  await scenario('Undo inside the 5 s window, then Drop', async () => {
    const { id } = await dev('POST', '/dev/card', card('Send Sam the pricing', 'Telegram → Sam\n"Pro is $15 a month."'))
    await until('card on the lens', async () => (await lens())?.id === id)
    await press('Send')
    await until('undo screen', async () => (await lens())?.type === 'undo', 5_000)
    await press('Undo')
    await until('card back', async () => (await lens())?.id === id, 5_000)
    if ((await deskCard(id)).approval !== 'pending') throw new Error('undo did not return the approval to pending')
    await press('Drop')
    const c = await until('dropped', async () => ((await deskCard(id))?.status === 'dropped' ? deskCard(id) : null), 5_000)
    return `nothing sent; card ${c.status}`
  })

  await scenario('Speech → promise detected → card (then dropped)', async () => {
    const t = Date.now()
    await dev('POST', '/dev/say', { text: 'So we are aligned on the pilot. What do you need from me?', role: 'other' })
    await dev('POST', '/dev/say', { text: "I'll send you the pilot plan and the one-pager by Friday.", role: 'self' })
    const v = await until('a detected card', () => newestCard(t), 60_000)
    await shot('05-detected')
    return `${v.kind}: "${v.action}" (${v.head})`
  })

  await scenario('Scheduling request → calendar check → schedule card (then dropped)', async () => {
    const t = Date.now()
    await dev('POST', '/dev/say', { text: 'Could we grab 30 minutes tomorrow at 3 pm to walk through the pilot numbers?', role: 'other' })
    const v = await until('a schedule card', () => newestCard(t, 'schedule'), 60_000)
    await shot('06-schedule')
    return `"${v.action}" · ${v.detail?.split('\n')[0] ?? ''}`
  })

  await scenario('Ask a question → answer with its source', async () => {
    await dev('POST', '/dev/ask', { question: 'When is my next meeting and who is in it?' })
    // A plain answer, or (equally right) the brief panel for that meeting.
    const v = await until('an answer', async () => { const v = await lens(); return (v?.type === 'answer' && v.answer !== 'Thinking…') || (v?.type === 'panel' && /^(NEXT|BRIEF)/.test(v.head)) ? v : null }, 60_000)
    await shot('07-answer')
    return v.type === 'panel' ? `brief: ${v.head}` : `"${v.answer.slice(0, 80)}" · ${v.source || 'no source'}`
  })

  await scenario('Edit a draft by voice', async () => {
    const { id } = await dev('POST', '/dev/card', card('Send Sam the deck', 'Telegram → Sam\n"Hi Sam, as discussed in our meeting earlier today I am attaching the deck for your review."'))
    await until('card on the lens', async () => (await lens())?.id === id)
    const before = (await lens()).detail
    await dev('POST', '/dev/ask', { cardId: id, instruction: 'make it shorter and say I will call on Thursday' })
    const v = await until('the draft changes', async () => { const v = await lens(); return v?.id === id && v.detail !== before ? v : null }, 60_000)
    await shot('08-edited')
    return `now: ${v.detail.split('\n').slice(1).join(' ')}`
  })

  await scenario('Ask from your own notes → answer cites the Notion page', async () => {
    await dev('POST', '/dev/ask', { question: 'What is blocking the recording consent review?' })
    const v = await until('an answer', async () => { const v = await lens(); return v?.type === 'answer' && v.answer !== 'Thinking…' ? v : null }, 60_000)
    await shot('07b-notion-answer')
    if (!/Notion/.test(v.source)) throw new Error(`answered without Notion: ${v.answer} · ${v.source}`)
    return `"${v.answer}" · ${v.source}`
  })

  await scenario('Incoming Telegram message → card with a drafted reply', async () => {
    const t = Date.now()
    await dev('POST', '/dev/incoming', { chatId: 'me', chatTitle: 'Saved Messages', from: 'Priya', text: 'Can you share the pilot plan before standup tomorrow? Want to walk the team through it.' })
    const v = await until('reply card', () => newestCard(t, 'reply'), 60_000)
    await shot('08b-telegram-reply')
    if (!v.actions.some((a: { id: string }) => a.id === 'send')) throw new Error(`no drafted reply: ${v.detail}`)
    return `${v.head} · ${v.detail.split('\n').join(' ')}`
  })

  await scenario('"Clear my inbox" → one card per email → Archive', async () => {
    await dev('POST', '/dev/ask', { question: 'Clear my inbox' })
    const a = await until('inbox answer', async () => { const v = await lens(); return v?.type === 'answer' && v.source?.startsWith('GMAIL') ? v : null }, 90_000)
    await shot('08c-inbox-answer')
    await press('Got it')
    const first = await until('first inbox card', async () => { const v = await lens(); return v?.type === 'card' && v.head.startsWith('INBOX') ? v : null }, 15_000)
    await shot('08d-inbox-card')
    await press('Archive')
    await until('archived', async () => (await deskCard(first.id))?.status === 'done', 15_000)
    const next = await until('next card', async () => { const v = await lens(); return v?.type === 'card' && v.id !== first.id ? v : null }, 15_000)
    await shot('08e-inbox-next')
    return `${a.answer} · archived "${first.action}" · next: ${next.head}`
  })

  await scenario('"Add a task" → Notion row after one tap', async () => {
    await dev('POST', '/dev/ask', { question: 'Add a task: Kept test task, send Dana the DPA template by Wednesday' })
    await until('task answer', async () => { const v = await lens(); return v?.type === 'answer' && v.source?.startsWith('NOTION') ? v : null }, 60_000)
    await press('Got it')
    const c = await until('task card', async () => { const v = await lens(); return v?.type === 'card' && v.head.startsWith('ADD TASK') ? v : null }, 15_000)
    await shot('08f-task-card')
    await press('Add')
    await until('added', async () => ((await deskCard(c.id))?.approval === 'sent' ? true : null), 20_000)
    // Read the database itself (Notion's search index lags new rows by seconds).
    const dbId = await projectsDb(openDb(process.env.DATABASE_PATH ?? './data/kept.db'))
    const rows = (await notionApi(`databases/${dbId}/query`, { filter: { property: 'Name', title: { equals: c.action } } })).results as { id: string }[]
    if (!rows.length) throw new Error('no row in Notion')
    for (const r of rows) await notionApi(`pages/${r.id}`, { archived: true }, 'PATCH') // a test: leave the board as it was
    return `"${c.action}" → Notion row created (then archived)`
  })

  await scenario('Chat with @KeptBot (glasses off): a question about your projects', async () => {
    const r = await dev('POST', '/dev/bot', { text: 'Who owns the ring gesture QA and is it blocked?' })
    if (!r.text || /couldn't/i.test(r.text)) throw new Error(r.text)
    return `"${r.text}" · ${r.source}`
  })

  let jobId = ''
  await scenario('Ask for work → background job starts → keep going', async () => {
    const t = Date.now()
    await dev('POST', '/dev/ask', { question: 'Research Notion the company and draft a one-page brief on how they make money' })
    const v = await until('job started', async () => { const v = await lens(); return v?.type === 'answer' && v.source?.startsWith('JOB') ? v : null }, 60_000)
    await shot('09-job-started')
    jobId = (await status()).jobs.find((j: { at: number }) => j.at >= t)?.id ?? ''
    if (!jobId) throw new Error('no job was enqueued')
    return v.source
  })

  await scenario('"How is that going?" → live job status', async () => {
    await dev('POST', '/dev/ask', { question: 'How is that research going?' })
    const v = await until('jobs answer', async () => { const v = await lens(); return v?.type === 'answer' && v.source?.startsWith('JOBS') ? v : null }, 60_000)
    await shot('10-job-status')
    return `"${v.answer}"`
  })

  await scenario('Job finishes → DONE card + Doc in Drive /Kept', async () => {
    if (!jobId) throw new Error('no job from the previous scenario')
    const j = await until('job done', async () => { const j = (await status()).jobs.find((x: { id: string }) => x.id === jobId); return j && ['done', 'failed', 'cancelled'].includes(j.status) ? j : null }, 180_000)
    if (j.status !== 'done') throw new Error(`job ${j.status}: ${j.error ?? ''}`)
    // An answer still open holds Desk updates behind it (by design); close it as the wearer would.
    for (let k = 0; k < 2; k++) { const v = await lens(); if ((v?.type === 'answer' || v?.type === 'panel') && v.actions.length === 1) await sleep(1200), await sim('click'), await sleep(800) }
    const v = await until('DONE card', async () => { const v = await lens(); return v?.type === 'card' && v.kind === 'job' && v.head.startsWith('DONE') ? v : null }, 15_000)
    await shot('11-job-done')
    return `${j.steps} steps · ${j.url ? 'doc saved' : 'no doc'} · "${v.action}"`
  })

  await scenario('"Stop that" → background job cancelled', async () => {
    const { id } = await dev('POST', '/dev/job', { request: 'Draft a long memo comparing ten note-taking apps on pricing, sync and offline use', title: 'Memo: note apps' })
    await dev('POST', '/dev/ask', { question: 'Stop that background task' })
    const v = await until('stopped answer', async () => { const v = await lens(); return v?.type === 'answer' && v.source === 'JOBS' ? v : null }, 60_000)
    await shot('12-job-stopped')
    const j = (await status()).jobs.find((x: { id: string }) => x.id === id)
    if (j?.status !== 'cancelled') throw new Error(`job is ${j?.status} (answer: ${v.answer})`)
    return `"${v.answer}"`
  })

  for (const [kind, ask, file] of [['brief', 'Brief me on my next meeting', '13-brief'], ['status', 'How are my projects doing?', '14-status']] as const) {
    await scenario(`"${ask}" → ${kind} panel`, async () => {
      await dev('POST', '/dev/ask', { question: ask })
      const v = await until(`${kind} panel`, async () => { const v = await lens(); return v?.type === 'panel' && !/preparing|reading/.test(v.head) ? v : null }, 90_000)
      await shot(file)
      return `${v.head} | ${v.left.join(' / ')} | ${v.right.join(' / ')} | ${v.foot}`
    })
  }

  await scenario('Routine by voice: "every Friday at 4 pm, draft my weekly update"', async () => {
    await dev('POST', '/dev/ask', { question: "Every Friday at 4 pm, draft my weekly update from Notion and this week's threads" })
    const v = await until('routine saved', async () => { const v = await lens(); return v?.type === 'answer' && v.source?.startsWith('ROUTINE') ? v : null }, 60_000)
    await shot('15-routine')
    const r = (await status()).routines.at(-1)
    if (r) await dev('POST', '/dev/routine', { remove: r.id }) // a test: don't leave it firing every Friday
    if (v.source !== 'ROUTINE · saved') throw new Error(v.answer)
    return `"${v.answer}" · stored as ${r?.days.join(' ')} ${r?.at}`
  })

  await scenario('Brief arrives ~10 min before a meeting → Show brief → panel', async () => {
    const { id: eventId } = await dev('POST', '/dev/event', { minutes: 9, title: 'Kept test · pilot review' })
    try {
      await dev('POST', '/dev/routine', { tick: true })
      const c = await until('brief card', async () => { const v = await lens(); return v?.type === 'card' && v.kind === 'brief' ? v : null }, 20_000)
      await shot('16-brief-card')
      await press('Show brief')
      const v = await until('brief panel', async () => { const v = await lens(); return v?.type === 'panel' && !/preparing/.test(v.head) ? v : null }, 90_000)
      await shot('17-brief-panel')
      return `card "${c.head} · ${c.action}" → ${v.head}`
    } finally {
      await dev('POST', '/dev/event', { deleteId: eventId })
    }
  })

  await scenario('Ambient: Quiet while people talk', async () => {
    await dev('POST', '/dev/say', { text: 'Okay, let us move on to the hiring plan.', role: 'other' })
    const v = await until('quiet ambient', async () => { const v = await lens(); return v?.type === 'ambient' && v.quiet ? v : null }, 10_000)
    await shot('18-quiet')
    return `mode ${v.mode}, ${v.waiting} waiting, ${v.jobs} jobs`
  })

  await scenario('Ambient: Glance once the room goes quiet', async () => {
    const v = await until('glance ambient', async () => { const v = await lens(); return v?.type === 'ambient' && !v.quiet ? v : null }, 30_000)
    await shot('19-glance')
    return v.next ? `next: ${v.next.at} ${v.next.title}` : 'no event soon'
  })

  const pass = results.filter((r) => r.ok).length
  const md = [
    '# Kept: end-to-end scenario run',
    '',
    `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC against the live stack: the Kept server, the Even Hub simulator (real taps through its automation API) and the real services (Deepgram is bypassed: speech is injected as text). **${pass}/${results.length} passed.** Re-run with \`npm run scenarios\` in \`kept/server\`.`,
    '',
    '| # | Scenario | Result | Time | What the lens showed |',
    '| --- | --- | --- | --- | --- |',
    ...results.map((r, i) => `| ${i + 1} | ${r.name} | ${r.ok ? 'pass' : '**FAIL**'} | ${(r.ms / 1000).toFixed(1)} s | ${r.note.replace(/\|/g, '/').replace(/\n/g, ' ')} |`),
    '',
    '## Screens',
    '',
    ...results.flatMap((r) => r.shots.map((s) => `**${r.name}**: \`${s}\`\n\n![${s}](scenarios/${s}.png)\n`)),
  ].join('\n')
  writeFileSync(`${OUT}scenarios.md`, md)
  console.log(`\n${pass}/${results.length} passed · report: docs/hackathon/test/scenarios.md`)
  process.exit(pass === results.length ? 0 : 1)
}

await main()
