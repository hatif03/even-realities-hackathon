import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { CLOSE_UNPAIRED } from '../../shared/protocol.ts'
import { dotSvg } from '../../shared/dotfont.ts'
import type { Db } from './db.ts'
import { confirmPairing, deviceForToken, pairingStatus, startPairing } from './pairing.ts'
import { runSession, type Session } from './session.ts'
import { createDesk } from './desk.ts'
import { randomBytes } from 'node:crypto'
import { authUrl, finishAuth, googleConfigured, googleEmail } from './google.ts'
import { startBot } from './telegram-bot.ts'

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
  // Glasses off (no lens connected) → anything that would send asks in Telegram instead.
  desk.on((e) => {
    if (!bot) return
    if (e.type === 'added' && sessions.size === 0 && desk.card(e.cardId)?.approval) void bot.popup(e.cardId).catch((err) => console.warn('[bot] popup failed:', err.message))
    if (e.type === 'sent') void bot.settle(e.cardId, '√ Sent')
    if (e.type === 'failed') void bot.settle(e.cardId, "! Couldn't send")
    if (e.type === 'dropped') void bot.settle(e.cardId, 'Dropped.')
  })
  // Steps after pairing (Google, Telegram) need the short-lived cookie issued when the code was confirmed.
  const setupTokens = new Map<string, number>()
  const cookie = (req: IncomingMessage) => /(?:^|;\s*)kept_setup=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
  const inSetup = (req: IncomingMessage) => (setupTokens.get(cookie(req)) ?? 0) > Date.now()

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
      if (route === 'GET /pair') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAIR_PAGE)
      if (route === 'POST /pair/confirm') {
        const result = confirmPairing(db, String((await readJson(req)).code ?? ''))
        if (result === 'ok') {
          const t = randomBytes(18).toString('base64url')
          setupTokens.set(t, Date.now() + 30 * 60_000)
          res.setHeader('set-cookie', `kept_setup=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1800`)
        }
        return json(result === 'ok' ? 200 : result === 'locked' ? 429 : 400, { result })
      }
      if (route === 'GET /pair/setup') {
        return json(200, { setup: inSetup(req), google: { configured: googleConfigured(), email: inSetup(req) ? (googleEmail(db) ?? null) : null }, telegram: { configured: Boolean(bot), linked: bot?.linked() ?? false } })
      }
      if (route === 'GET /oauth/google/start') {
        if (!inSetup(req) || !googleConfigured()) return json(403, { error: 'pair first' })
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
        if (!inSetup(req) || !bot) return json(403, { error: 'pair first' })
        return json(200, { url: bot.linkUrl() })
      }
      // Development hooks, behind DEBUG_TOKEN: inject heard speech, or push a view to every lens.
      const dev = Boolean(process.env.DEBUG_TOKEN) && req.headers.authorization === `Bearer ${process.env.DEBUG_TOKEN}`
      if (route === 'POST /dev/say' && dev) {
        const { text, role } = await readJson(req)
        sessions.forEach((s) => s.inject(String(text), role))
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
      const session = runSession(ws, device, db, desk)
      sessions.add(session)
      ws.on('close', () => sessions.delete(session))
    })
  })

  return { server, sessions, desk, bot }
}
