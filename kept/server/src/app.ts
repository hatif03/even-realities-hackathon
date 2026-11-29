import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { CLOSE_UNPAIRED } from '../../shared/protocol.ts'
import { dotSvg } from '../../shared/dotfont.ts'
import type { Db } from './db.ts'
import { confirmPairing, createWebSession, deviceForToken, endWebSession, pairingStatus, startPairing, webSessionValid } from './pairing.ts'
import { runSession, type Session } from './session.ts'
import { createDesk } from './desk.ts'
import { authUrl, finishAuth, gfetch, googleConfigured, googleEmail, sendEmail } from './google.ts'
import { getSecret, getSetting, putSecret } from './secrets.ts'
import { refreshDemo } from './demo.ts'
import { startBot } from './telegram-bot.ts'
import { createTgUser, tgUserConfigured } from './tg-user.ts'
import { useCalendar, useGmail, useNotion, useTelegram } from './executor.ts'
import { insertEvent, localHHMM } from './scheduler.ts'
import { createRoutines, type Routines } from './routines.ts'
import { briefPanel } from './panels.ts'
import { createAgent } from './agent.ts'
import { archiveMail, draftReply, telegramCard } from './inbox.ts'
import { addTask, finishNotion, notionApi, notionAuthUrl, notionConfigured, notionOAuth } from './notion.ts'
import { putSetting } from './secrets.ts'
import { watchList, type Incoming } from './tg-user.ts'
import { selftest } from './selftest.ts'
import { createJobs, type Job } from './jobs.ts'
import { taskRunner } from './task.ts'

const PAIR_PAGE = readFileSync(new URL('../web/pair.html', import.meta.url), 'utf8').replace('{{LOGO}}', dotSvg('KEPT', 5))
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization' }

async function readJson(req: IncomingMessage, limit = 10_000): Promise<any> {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > limit) throw new Error('too large')
  }
  return body ? JSON.parse(body) : {}
}

export function createApp(db: Db, opts: { bot?: boolean; telegram?: boolean } = {}) {
  // A hosted instance gets its Google account from the environment (no OAuth redirect to register there).
  if (process.env.KEPT_GOOGLE_REFRESH_TOKEN) {
    putSecret(db, 'google.refresh', process.env.KEPT_GOOGLE_REFRESH_TOKEN)
    putSetting(db, 'google.email', process.env.KEPT_GOOGLE_EMAIL || 'demo')
    if (!getSetting(db, 'google.connectedAt')) putSetting(db, 'google.connectedAt', String(Date.now()))
  }
  // The public judge server keeps the demo world alive: a meeting always coming up, mail waiting.
  if (process.env.KEPT_DEMO_WORLD === '1') {
    const tick = () => void (googleEmail(db) ? refreshDemo(db) : Promise.resolve()).catch((err) => console.warn('[demo] refresh failed:', err.message))
    tick()
    setInterval(tick, 15 * 60_000).unref()
  }
  const sessions = new Set<Session>()
  const desk = createDesk(db, (v) => sessions.forEach((s) => s.show(v)))
  const bot = opts.bot === false ? null : startBot(db, desk)
  // The wearer's own Telegram account: Kept sends as them, only through approved payloads.
  const tg = createTgUser(db)
  useTelegram(tg)
  useCalendar((p) => insertEvent(db, p))
  useGmail((p) => sendEmail(db, p))
  useNotion((p) => addTask(db, p))

  // Background jobs: each state change becomes a lens card, or a Telegram message when no lens is open.
  let tz = getSetting(db, 'tz') || process.env.KEPT_TZ || 'UTC' // the glasses' zone, remembered from their last hello
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const away = () => sessions.size === 0
  let routines: Routines | null = null
  const viaTelegram = (job: Job) => (job.input as { via?: string } | null)?.via === 'telegram'
  function onJob(job: Job) {
    const ref = `job:${job.id}`
    const routineId = (job.input as { routineId?: string } | null)?.routineId
    if (routineId && (job.status === 'done' || job.status === 'failed')) routines?.outcome(routineId, job.status === 'done')
    if (job.status === 'done' && job.result) {
      const [first = 'Done.', ...rest] = job.result.summary
      desk.add({ kind: 'job', head: `DONE · ${job.title}`, action: first, detail: [...rest, ...(job.result.url ? ['+ Doc saved in Drive /Kept'] : [])].join('\n'), actions: [{ id: 'ok', label: 'Got it' }, { id: 'drop', label: 'Dismiss' }], flags: [], priority: 75 }, undefined, ref)
      if (away() || viaTelegram(job)) void bot?.notify(`<b>Done · ${esc(job.title)}</b>\n${job.result.summary.map(esc).join('\n')}`, { url: job.result.url }).catch(() => {})
    } else if (job.status === 'needs_input' && job.question) {
      const q = job.question
      const cardId = desk.add({ kind: 'job', head: `QUESTION · ${job.title}`, action: q.text, detail: 'Your background job needs one answer.', actions: [...q.choices.map((c, i) => ({ id: `answer:${i}`, label: c })), { id: 'drop', label: 'Stop the job' }], flags: [], priority: 85 }, undefined, ref)
      if (away()) void bot?.notify(`<b>${esc(job.title)}</b> needs one answer:\n${esc(q.text)}`, { cardId, choices: q.choices }).catch(() => {})
    } else if (job.status === 'failed') {
      desk.add({ kind: 'job', head: `FAILED · ${job.title}`, action: (job.error ?? 'Something went wrong').slice(0, 60), detail: 'Nothing was sent anywhere.', actions: [{ id: 'retry', label: 'Retry' }, { id: 'drop', label: 'Dismiss' }], flags: [], priority: 60 }, undefined, ref)
      if (away()) void bot?.notify(`<b>Failed · ${esc(job.title)}</b>\n${esc(job.error ?? '')}`).catch(() => {})
    } else desk.refresh() // queued / running / cancelled: the running count on the lens
  }
  const jobs = createJobs(db, { task: taskRunner({ db, tz: () => tz, tg }) }, { onChange: (j) => onJob(j) })
  desk.setJobCounter(jobs.active)
  // Routines: spoken standing instructions run as jobs; a brief card arrives ~10 min before each meeting.
  routines = createRoutines(db, {
    tz: () => tz,
    enqueue: (title, input) => jobs.enqueue('task', title, input),
    brief(ev) {
      const mins = Math.max(1, Math.round((ev.start - Date.now()) / 60_000))
      const who = ev.attendees[0] ? ` with ${ev.attendees[0].name}${ev.attendees.length > 1 ? ` +${ev.attendees.length - 1}` : ''}` : ''
      desk.add({ kind: 'brief', head: `BRIEF · ${localHHMM(ev.start, tz)} ${ev.title}`, action: `In ${mins} min${who}`, detail: 'Who they are, the last thread,\nwhat you owe and the notes.', actions: [{ id: 'brief', label: 'Show brief' }, { id: 'drop', label: 'Dismiss' }], flags: [], priority: 90 }, undefined, `brief:${ev.id}`)
      if (away() && bot)
        void briefPanel(db, { tz, tg, openItems: [] })
          .then((p) => bot.notify(`<b>${esc(p.head)}</b>\n${[...p.left, '', ...p.right].map(esc).join('\n')}\n<i>${esc(p.foot)}</i>`))
          .catch((err) => console.warn('[brief] telegram failed:', err.message))
    },
  })
  desk.on((e) => {
    if (e.type !== 'action' || e.actionId !== 'brief') return
    desk.settle(e.cardId)
    sessions.forEach((s) => void s.panel('brief'))
  })

  // One agent behind every surface: Ask on the lens and chat with @KeptBot (text or voice notes).
  const agent = createAgent({ db, desk, jobs, routines, tg, tz: () => tz })
  bot?.onText(async (text) => {
    console.log(`[bot] request: ${text.slice(0, 80)}`)
    const r = await agent.handle(text, 'telegram')
    // Asked from Telegram, so anything to approve is shown there too (the lens gets it as well).
    if (!away()) for (const id of r.cardIds) if (desk.card(id)?.approval) void bot.popup(id).catch(() => {})
    return { text: r.text, source: r.source }
  })

  // New Telegram messages in the chats the wearer picked → a card with a drafted reply. A newer message
  // from the same chat replaces its waiting card, so a busy chat is one card, not ten.
  const replyCards = new Map<string, string>()
  async function onIncoming(m: Incoming, withHistory = true) {
    try {
      // The chat's recent lines for context, always ending with this message (history can lag the event).
      const recent = withHistory ? await tg.history(m.chatId, 6).catch(() => []) : []
      const thread = [...recent.filter((x) => x.text !== m.text).slice(-5), { who: m.from, text: m.text, out: false }]
      const r = await draftReply(thread, 'Telegram')
      const built = telegramCard(m, r)
      const prev = replyCards.get(m.chatId)
      if (prev && desk.card(prev)?.status === 'pending') desk.act(prev, 'drop', 0)
      replyCards.set(m.chatId, desk.add(built.card, built.approval, `tg:${m.chatId}`))
      console.log(`[telegram] new message in ${m.chatTitle} → card${r.draft ? ' with a reply' : ''}`)
    } catch (err) {
      console.warn('[telegram] incoming failed:', (err as Error).message)
    }
  }
  tg.onIncoming((m) => void onIncoming(m))

  // Inbox cards: Archive is the wearer's own mailbox (no approval); a sent reply archives its email too.
  desk.on((e) => {
    const ref = e.ref ?? desk.card(e.cardId)?.ref
    if (!ref?.startsWith('gmail:')) return
    const id = ref.slice(6)
    if (e.type === 'action' && e.actionId === 'archive') {
      desk.settle(e.cardId)
      void archiveMail(db, id).catch((err) => console.warn('[gmail] archive failed:', err.message))
    }
    if (e.type === 'sent') void archiveMail(db, id).catch(() => {})
  })
  desk.on((e) => {
    const ref = e.ref ?? desk.card(e.cardId)?.ref
    if (!ref?.startsWith('job:')) return
    const job = jobs.get(ref.slice(4))
    if (!job) return
    if (e.type === 'action' && e.actionId?.startsWith('answer:') && job.question) {
      const choice = job.question.choices[Number(e.actionId.slice(7))]
      if (choice && jobs.answer(job.id, choice)) desk.settle(e.cardId)
    } else if (e.type === 'action' && e.actionId === 'retry') {
      jobs.enqueue(job.kind, job.title, job.input)
      desk.settle(e.cardId)
    } else if (e.type === 'dropped' && job.status === 'needs_input') jobs.cancel(job.id)
    desk.refresh()
  })
  if ((opts.telegram ?? opts.bot) !== false)
    void tg.connect().then((ok) => ok && console.log(`[telegram] account connected (${tg.me()})`)).catch((err) => console.warn('[telegram] reconnect failed:', err.message))
  // Glasses off (no lens connected) → anything that would send asks in Telegram instead.
  desk.on((e) => {
    if (!bot) return
    if (e.type === 'added' && sessions.size === 0 && desk.card(e.cardId)?.approval) void bot.popup(e.cardId).catch((err) => console.warn('[bot] popup failed:', err.message))
    if (e.type === 'sent') void bot.settle(e.cardId, '√ Sent')
    if (e.type === 'failed') void bot.settle(e.cardId, "! Couldn't send")
    if (e.type === 'dropped') void bot.settle(e.cardId, 'Dropped.')
  })
  // Dashboard sign-in: confirming a code from the glasses issues a 30-day HttpOnly session cookie.
  const cookie = (req: IncomingMessage) => /(?:^|;\s*)kept_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
  const signedIn = (req: IncomingMessage) => webSessionValid(db, cookie(req))

  function status() {
    const connectedAt = Number(getSetting(db, 'google.connectedAt') ?? 0)
    const devices = [...sessions]
    return {
      glasses: { connected: devices.length > 0, mode: devices[0]?.mode() ?? null },
      google: { configured: googleConfigured(), email: googleEmail(db) ?? null, renewBy: connectedAt ? connectedAt + 7 * 864e5 : null },
      telegram: { configured: Boolean(bot), linked: bot?.linked() ?? false, bot: getSetting(db, 'tg.botUsername') ?? null, account: { configured: tgUserConfigured(), connected: tg.connected(), me: tg.connected() ? (tg.me() ?? null) : null }, watch: watchList(db) },
      speech: { deepgram: Boolean(process.env.DEEPGRAM_API_KEY) },
      notion: { configured: notionConfigured(db), own: Boolean(getSecret(db, 'notion.token')), oauth: notionOAuth(), signedIn: Boolean(getSecret(db, 'notion.refresh')), workspace: getSetting(db, 'notion.workspace') || null },
      ai: { model: process.env.LLM_MODEL || 'IFM/K2-Horizon-375B-A23B', configured: Boolean(process.env.LLM_API_KEY || process.env.IFM_API_KEY) },
      desk: desk.list(),
      routines: routines?.list() ?? [],
      jobs: jobs.list(8).map((j) => ({ id: j.id, title: j.title, status: j.status, progress: j.progress, steps: j.steps, error: j.error, summary: j.result?.summary ?? [], url: j.result?.url ?? null, at: j.createdAt })),
    }
  }

  const server = createServer(async (req, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local')
    const json = (code: number, body: unknown) =>
      res.writeHead(code, { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    const route = `${req.method} ${url.pathname}`
    try {
      if (req.method === 'OPTIONS') return void res.writeHead(204, { ...CORS, 'access-control-allow-methods': 'GET, POST' }).end()
      if (route === 'GET /health') return json(200, { ok: true, deepgram: Boolean(process.env.DEEPGRAM_API_KEY), sessions: sessions.size })
      if (route === 'POST /pair/start') return json(200, startPairing(db))
      if (route === 'GET /pair/status') return json(200, pairingStatus(db, url.searchParams.get('pairId') ?? ''))
      if (route === 'GET /pair' || route === 'GET /') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAIR_PAGE)
      if (route === 'POST /pair/confirm') {
        const result = confirmPairing(db, String((await readJson(req)).code ?? ''))
        if (result === 'ok' && !signedIn(req)) {
          const { token, maxAge } = createWebSession(db)
          res.setHeader('set-cookie', `kept_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`)
        }
        return json(result === 'ok' ? 200 : result === 'locked' ? 429 : 400, { result })
      }
      if (route === 'GET /api/status') return json(signedIn(req) ? 200 : 401, signedIn(req) ? { signedIn: true, ...status() } : { signedIn: false })
      if (route === 'POST /api/test-card') {
        if (!signedIn(req)) return json(401, { error: 'sign in' })
        // With Telegram connected the test is real: a message to your own Saved Messages.
        const real = tg.connected()
        const text = 'This is a test from Kept.'
        const id = desk.add(
          { kind: 'promise', head: 'TEST · from the dashboard', action: 'Send yourself a test message', detail: `${real ? 'Telegram → Saved Messages' : 'Dev log → you'}\n"${text}"`, actions: [{ id: 'send', label: 'Send' }, { id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }], flags: [], priority: 60 },
          real ? { kind: 'telegram.send', payload: { peerId: 'me', to: 'Saved Messages', text }, label: 'Sending to you' } : { kind: 'dev.log', payload: { to: 'you', text }, label: 'Sending test' },
        )
        return json(200, { id, popup: sessions.size === 0 && Boolean(bot?.linked()) })
      }
      // Telegram account login: phone → code (arrives in the Telegram app) → 2FA password if set.
      if (route.startsWith('POST /api/tg/')) {
        if (!signedIn(req)) return json(401, { error: 'sign in' })
        if (!tgUserConfigured()) return json(400, { error: 'TG_API_ID / TG_API_HASH missing on the server' })
        const body = await readJson(req)
        try {
          if (route === 'POST /api/tg/login') return json(200, { next: 'code', ...(await tg.startLogin(String(body.phone ?? '').trim())) })
          if (route === 'POST /api/tg/code') return json(200, { next: await tg.submitCode(String(body.code ?? '')) })
          if (route === 'POST /api/tg/password') {
            await tg.submitPassword(String(body.password ?? ''))
            return json(200, { next: 'done' })
          }
        } catch (err) {
          const reason = (err as { errorMessage?: string }).errorMessage ?? (err as Error).message
          console.warn('[telegram] login step failed:', reason) // never the code or password itself
          return json(400, { error: reason })
        }
      }
      if (route === 'POST /api/signout') {
        endWebSession(db, cookie(req))
        res.setHeader('set-cookie', 'kept_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0')
        return json(200, { ok: true })
      }
      if (route === 'GET /oauth/google/start') {
        if (!signedIn(req) || !googleConfigured()) return json(403, { error: 'pair first' })
        return void res.writeHead(302, { location: authUrl(db) }).end()
      }
      if (route === 'GET /oauth/notion/start') {
        if (!signedIn(req) || !notionOAuth()) return json(403, { error: 'pair first' })
        return void res.writeHead(302, { location: notionAuthUrl(db) }).end()
      }
      if (route === 'GET /oauth/notion/callback') {
        const done = (msg: string) => res.writeHead(302, { location: `/pair?notion=${encodeURIComponent(msg)}` }).end()
        if (url.searchParams.get('error')) return done('declined')
        try {
          await finishNotion(db, url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '')
          return void done('ok')
        } catch (err) {
          console.warn('[notion] connect failed:', (err as Error).message)
          return void done('failed')
        }
      }
      if (route === 'GET /oauth/google/callback') {
        const done = (msg: string) => res.writeHead(302, { location: `/pair?google=${encodeURIComponent(msg)}` }).end()
        if (url.searchParams.get('error')) return done('declined')
        try {
          await finishAuth(db, url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '')
          return void done('ok')
        } catch (err) {
          console.warn('[google] connect failed:', (err as Error).message)
          return void done('failed')
        }
      }
      if (route === 'POST /pair/telegram') {
        if (!signedIn(req) || !bot) return json(403, { error: 'pair first' })
        return json(200, { url: bot.linkUrl() })
      }
      // Development hooks, behind DEBUG_TOKEN: inject heard speech, or push a view to every lens.
      const dev = Boolean(process.env.DEBUG_TOKEN) && req.headers.authorization === `Bearer ${process.env.DEBUG_TOKEN}`
      if (route === 'POST /dev/say' && dev) {
        const { text, role } = await readJson(req)
        sessions.forEach((s) => s.inject(String(text), role))
        return json(200, { delivered: sessions.size })
      }
      if (route === 'GET /api/selftest') {
        if (!signedIn(req) && !dev) return json(401, { error: 'sign in' })
        return json(200, { checks: await selftest(db, { tg, botLinked: () => bot?.linked() ?? false, paid: url.searchParams.get('paid') === '1' }) })
      }
      if (route === 'POST /dev/job' && dev) {
        const { request, title } = await readJson(req)
        return json(200, { id: jobs.enqueue('task', String(title || request).slice(0, 40), { request: String(request) }) })
      }
      if (route.startsWith('POST /api/routines/') && route.endsWith('/toggle')) {
        if (!signedIn(req)) return json(401, { error: 'sign in' })
        const id = url.pathname.split('/')[3]
        const r = routines?.list().find((x) => x.id === id)
        return json(r ? 200 : 404, { ok: Boolean(r && routines?.toggle(id, !r.enabled)) })
      }
      if (route === 'POST /dev/routine' && dev) {
        const { title, request, days, at, tick, remove } = await readJson(req)
        if (tick) return void (await routines?.tick(), json(200, { ok: true }))
        if (remove) return json(200, { ok: routines!.remove(String(remove)) })
        return json(200, routines!.add(String(title), String(request), days, String(at)))
      }
      if (route.startsWith('POST /api/jobs/') && route.endsWith('/cancel')) {
        if (!signedIn(req)) return json(401, { error: 'sign in' })
        return json(200, { ok: jobs.cancel(url.pathname.split('/')[3]) })
      }
      if (route === 'POST /dev/ask' && dev) {
        const { question, cardId, instruction } = await readJson(req)
        for (const s of sessions) void (cardId ? s.edit(String(cardId), String(instruction)) : s.ask(String(question)))
        return json(200, { delivered: sessions.size })
      }
      if (route === 'POST /dev/card' && dev) {
        const { card, approval } = await readJson(req)
        return json(200, { id: desk.add(card, approval) })
      }
      if (route === 'POST /dev/panel' && dev) {
        const { kind } = await readJson(req)
        for (const s of sessions) void s.panel(kind === 'status' ? 'status' : 'brief')
        return json(200, { delivered: sessions.size })
      }
      if (route === 'POST /dev/pair' && dev) {
        // Scenario runner: confirm the newest code the lens is showing, as a person would on /pair.
        const row = db.prepare('SELECT code FROM pairings WHERE used = 0 AND expires_at > ? ORDER BY expires_at DESC LIMIT 1').get(Date.now()) as { code: string } | undefined
        return json(200, { result: row ? confirmPairing(db, row.code) : 'none' })
      }
      if (route === 'POST /dev/event' && dev) {
        // Scenario runner: a test event N minutes out (no attendees, so no invites), or delete one.
        const { minutes, title, deleteId } = await readJson(req)
        const events = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
        if (deleteId) return void (await gfetch(db, `${events}/${encodeURIComponent(String(deleteId))}?sendUpdates=none`, { method: 'DELETE' }), json(200, { ok: true }))
        const start = Date.now() + Number(minutes) * 60_000
        const iso = (t: number) => new Date(t).toISOString()
        return json(200, { id: await insertEvent(db, { summary: String(title), start: iso(start), end: iso(start + 30 * 60_000), timeZone: 'UTC', attendees: [] }) })
      }
      if (route === 'POST /api/notion/token') {
        // Your own Notion: an internal integration token, checked against Notion before it is kept (sealed).
        if (!signedIn(req)) return json(401, { error: 'sign in' })
        const token = String((await readJson(req)).token ?? '').trim()
        // A pasted token (or clearing it) replaces a sign-in, so it is never "renewed" away.
        const forget = () => (putSecret(db, 'notion.refresh', ''), putSetting(db, 'notion.workspace', ''))
        if (!token) return void (forget(), putSecret(db, 'notion.token', ''), json(200, { ok: true, cleared: true }))
        const me = await fetch('https://api.notion.com/v1/users/me', { headers: { authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' } }).then((r) => r.json()).catch(() => null)
        if (!me || me.object !== 'user') return json(400, { error: "Notion didn't accept that token." })
        forget()
        putSecret(db, 'notion.token', token)
        putSetting(db, 'notion.projectsDb', '')
        const shared = await notionApi('search', { page_size: 5 }, undefined, db).catch(() => ({ results: [] }))
        return json(200, { ok: true, bot: me.name ?? 'integration', pages: (shared.results ?? []).length })
      }
      if (route === 'POST /api/tg/watch' && (signedIn(req) || dev)) {
        // The chats whose new messages reach the lens, by name (comma-separated); empty = none.
        const names = String((await readJson(req)).names ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20)
        putSetting(db, 'tg.watch', names.join(', '))
        return json(200, { watch: watchList(db) })
      }
      if (route === 'POST /dev/incoming' && dev) {
        // Scenario runner: an incoming Telegram message through the same path as a real one.
        const m = await readJson(req)
        await onIncoming({ chatId: String(m.chatId ?? 'me'), chatTitle: String(m.chatTitle ?? 'Saved Messages'), from: String(m.from ?? 'Someone'), text: String(m.text ?? ''), isGroup: Boolean(m.isGroup), at: Date.now() }, false) // a staged message has no real history
        return json(200, { ok: true })
      }
      if (route === 'POST /dev/bot' && dev) {
        // Scenario runner: what @KeptBot would answer to a message (no Telegram round trip).
        const r = await agent.handle(String((await readJson(req)).text ?? ''), 'telegram')
        return json(200, r)
      }
      if (route === 'POST /dev/tg-group' && dev) {
        // Recording setup: a Telegram group of the wearer's own (only them) for demo sends to land in.
        return json(200, await tg.createGroup(String((await readJson(req)).title ?? 'Acme pilot')))
      }
      if (route === 'POST /dev/tg-clear' && dev) return json(200, { deleted: await tg.clearDemoChat() })
      if (route === 'POST /dev/drop' && dev) {
        // Scenario cleanup: drop a card without tapping (a mis-tap could land on Send).
        const { cardId } = await readJson(req)
        desk.act(String(cardId), 'drop', 0)
        return json(200, { status: desk.card(String(cardId))?.status ?? null })
      }
      if (route === 'GET /dev/status' && dev) return json(200, status())
      if (route === 'GET /dev/view' && dev) return json(200, { views: [...sessions].map((s) => s.view()) })
      if (route === 'POST /dev/view' && dev) {
        const { view } = await readJson(req)
        sessions.forEach((s) => s.show(view))
        return json(200, { delivered: sessions.size })
      }
      json(404, { error: 'not found' })
    } catch (err) {
      console.error(`[http] ${route}:`, err)
      json(400, { error: 'bad request' })
    }
  })

  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://local')
    if (url.pathname !== '/ws') return void socket.destroy()
    const device = deviceForToken(db, url.searchParams.get('token'))
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (!device) return ws.close(CLOSE_UNPAIRED, 'unpaired')
      const session = runSession(ws, device, db, desk, tg, { jobs, routines: routines ?? undefined, agent, onTz: (z) => void putSetting(db, 'tz', (tz = z)) })
      sessions.add(session)
      ws.on('close', () => sessions.delete(session))
    })
  })

  return { server, sessions, desk, bot, jobs }
}
