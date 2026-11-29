// Multi-user mode (KEPT_MULTI=1): one public server, a private Kept for each person who pairs. Every person
// gets their own database file and their own app instance, with their own Google, Telegram account, Notion
// token, cards, jobs and routines. This front server only routes. A pairing code creates the space;
// confirming it in a browser binds those glasses and that browser to it, and from then on the device token
// (glasses) or the session cookie (browser) says whose Kept a request is for. Nothing is shared.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openDb, type Db } from './db.ts'
import { createApp } from './app.ts'
import { confirmPairing, createWebSession, pairingStatus, startPairing } from './pairing.ts'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const MAX_TENANTS = Number(process.env.KEPT_MAX_TENANTS ?? 200)
const ABANDONED_MS = 60 * 60_000 // a space nobody finished pairing is deleted after an hour

export function startMulti(port: number) {
  const dir = join(process.env.KEPT_DATA_DIR ?? './data', 'tenants')
  mkdirSync(dir, { recursive: true })
  const index = new DatabaseSync(join(dir, '..', 'tenants.db'))
  index.exec(`CREATE TABLE IF NOT EXISTS device (hash TEXT PRIMARY KEY, tenant TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS session (hash TEXT PRIMARY KEY, tenant TEXT NOT NULL);`)
  const owner = (table: 'device' | 'session', token: string) => token ? ((index.prepare(`SELECT tenant FROM ${table} WHERE hash = ?`).get(sha(token)) as { tenant: string } | undefined)?.tenant ?? null) : null
  const bind = (table: 'device' | 'session', token: string, tenant: string) => index.prepare(`INSERT OR REPLACE INTO ${table} (hash, tenant) VALUES (?, ?)`).run(sha(token), tenant)

  // Each person's database and (once they're paired) their app.
  const dbs = new Map<string, Db>()
  const apps = new Map<string, Server>()
  const valid = (id: string) => /^[0-9a-f-]{36}$/.test(id) && existsSync(join(dir, `${id}.db`))
  const dbOf = (id: string) => dbs.get(id) ?? (dbs.set(id, openDb(join(dir, `${id}.db`))), dbs.get(id)!)
  const appOf = (id: string) => {
    let s = apps.get(id)
    if (!s) {
      s = createApp(dbOf(id), { bot: false, telegram: true }).server
      apps.set(id, s)
    }
    return s
  }
  const lobby = createApp(openDb(':memory:'), { bot: false, telegram: false }).server // signed-out pages and unknown devices

  // Pairing codes in flight: code → space. Abandoned spaces are swept.
  const pending = new Map<string, { tenant: string; until: number }>()
  const sweep = () => {
    const now = Date.now()
    for (const [code, p] of pending) if (p.until < now) pending.delete(code)
    const used = new Set((index.prepare('SELECT DISTINCT tenant FROM device').all() as { tenant: string }[]).map((r) => r.tenant))
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.db'))) {
      const id = f.slice(0, -3)
      if (!used.has(id) && ![...pending.values()].some((p) => p.tenant === id) && now - statSync(join(dir, f)).mtimeMs > ABANDONED_MS) {
        dbs.get(id)?.close?.()
        dbs.delete(id)
        for (const suffix of ['', '-wal', '-shm']) rmSync(join(dir, f + suffix), { force: true })
      }
    }
  }
  setInterval(sweep, 10 * 60_000).unref()
  // Resume everyone's routines and jobs after a restart.
  for (const row of index.prepare('SELECT DISTINCT tenant FROM device').all() as { tenant: string }[]) if (valid(row.tenant)) appOf(row.tenant)

  const cookieToken = (req: IncomingMessage) => /(?:^|;\s*)kept_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
  const readBody = (req: IncomingMessage) => new Promise<any>((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e5) req.destroy() }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}) } catch { ok({}) } }) })
  const starts: number[] = [] // ponytail: one global rate for new spaces; per-IP limits if this is ever abused

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local')
    const json = (code: number, body: unknown, headers: Record<string, string> = {}) =>
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...headers }).end(JSON.stringify(body))
    const route = `${req.method} ${url.pathname}`
    try {
      if (route === 'GET /health') return json(200, { ok: true, multi: true, spaces: apps.size })
      if (route === 'OPTIONS /pair/start' || route === 'OPTIONS /pair/status') return void res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type' }).end()
      // The glasses ask for a code: a new, empty space is made for them.
      if (route === 'POST /pair/start') {
        const now = Date.now()
        while (starts.length && starts[0] < now - 60_000) starts.shift()
        if (starts.length > 30 || readdirSync(dir).filter((f) => f.endsWith('.db')).length >= MAX_TENANTS) return json(429, { error: 'busy, try again in a minute' })
        starts.push(now)
        const tenant = randomUUID()
        const p = startPairing(dbOf(tenant))
        pending.set(p.code, { tenant, until: p.expiresAt })
        return json(200, { ...p, pairId: `${tenant}.${p.pairId}` })
      }
      // The glasses wait for the code to be typed; the device token comes back once, and is bound here.
      if (route === 'GET /pair/status') {
        const [tenant, pairId] = String(url.searchParams.get('pairId') ?? '').split('.')
        if (!tenant || !pairId || !valid(tenant)) return json(200, { state: 'expired' })
        const s = pairingStatus(dbOf(tenant), pairId) as { state: string; deviceToken?: string }
        if (s.deviceToken) bind('device', s.deviceToken, tenant)
        return json(200, s)
      }
      // A person types the code: that space becomes theirs in this browser.
      if (route === 'POST /pair/confirm') {
        const code = String((await readBody(req)).code ?? '').replace(/\D/g, '')
        const p = pending.get(code)
        if (!p || p.until < Date.now()) return json(400, { result: 'bad' })
        const result = confirmPairing(dbOf(p.tenant), code)
        if (result !== 'ok') return json(result === 'locked' ? 429 : 400, { result })
        pending.delete(code)
        const { token, maxAge } = createWebSession(dbOf(p.tenant))
        bind('session', token, p.tenant)
        appOf(p.tenant)
        return json(200, { result }, { 'set-cookie': `kept_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}` })
      }
      const tenant = owner('session', cookieToken(req))
      ;(tenant && valid(tenant) ? appOf(tenant) : lobby).emit('request', req, res)
    } catch (err) {
      console.error('[multi] request failed:', (err as Error).message)
      if (!res.headersSent) json(500, { error: 'internal error' })
    }
  })

  // The glasses' socket goes to the space their device token belongs to; an unknown token gets "unpaired".
  server.on('upgrade', (req, socket, head) => {
    const token = new URL(req.url ?? '/', 'http://local').searchParams.get('token') ?? ''
    const tenant = owner('device', token)
    ;(tenant && valid(tenant) ? appOf(tenant) : lobby).emit('upgrade', req, socket, head)
  })

  server.listen(port, () => console.log(`kept (multi-user) on http://localhost:${port} · ${apps.size} spaces resumed`))
  return server
}
