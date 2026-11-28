import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { CLOSE_UNPAIRED } from '../../shared/protocol.ts'
import { dotSvg } from '../../shared/dotfont.ts'
import type { Db } from './db.ts'
import { confirmPairing, createWebSession, deviceForToken, endWebSession, pairingStatus, startPairing, webSessionValid } from './pairing.ts'
import { runSession, type Session } from './session.ts'
import { createDesk } from './desk.ts'
import { authUrl, finishAuth, googleConfigured, googleEmail } from './google.ts'
import { getSetting } from './secrets.ts'
import { startBot } from './telegram-bot.ts'
import { createTgUser, tgUserConfigured } from './tg-user.ts'
import { useCalendar, useTelegram } from './executor.ts'
import { insertEvent } from './scheduler.ts'
import { selftest } from './selftest.ts'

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

export function createApp(db: Db, opts: { bot?: boolean } = {}) {
  const sessions = new Set<Session>()
  const desk = createDesk(db, (v) => sessions.forEach((s) => s.show(v)))
  const bot = opts.bot === false ? null : startBot(db, desk)
  // The wearer's own Telegram account: Kept sends as them, only through approved payloads.
  const tg = createTgUser(db)
  useTelegram(tg)
  useCalendar((p) => insertEvent(db, p))
  if (opts.bot !== false)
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
      telegram: { configured: Boolean(bot), linked: bot?.linked() ?? false, bot: getSetting(db, 'tg.botUsername') ?? null, account: { configured: tgUserConfigured(), connected: tg.connected(), me: tg.connected() ? (tg.me() ?? null) : null } },
      speech: { deepgram: Boolean(process.env.DEEPGRAM_API_KEY) },
      ai: { model: process.env.LLM_MODEL || 'IFM/K2-Horizon-375B-A23B', configured: Boolean(process.env.LLM_API_KEY || process.env.IFM_API_KEY) },
      desk: desk.list(),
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
        return void res.writeHead(302, { location: authUrl() }).end()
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
      if (route === 'POST /dev/ask' && dev) {
        const { question, cardId, instruction } = await readJson(req)
        for (const s of sessions) void (cardId ? s.edit(String(cardId), String(instruction)) : s.ask(String(question)))
        return json(200, { delivered: sessions.size })
      }
      if (route === 'POST /dev/card' && dev) {
        const { card, approval } = await readJson(req)
        return json(200, { id: desk.add(card, approval) })
      }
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
      const session = runSession(ws, device, db, desk, tg)
      sessions.add(session)
      ws.on('close', () => sessions.delete(session))
    })
  })

  return { server, sessions, desk, bot }
}
