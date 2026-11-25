import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { Db } from './db.ts'

const TTL_MS = 10 * 60_000
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

// The glasses ask for a code; a person types it on /pair; the glasses then collect a device token once.
export function startPairing(db: Db, now = Date.now()) {
  const id = randomUUID()
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  db.prepare('INSERT INTO pairings (id, code, expires_at) VALUES (?, ?, ?)').run(id, code, now + TTL_MS)
  return { pairId: id, code, expiresAt: now + TTL_MS }
}

// ponytail: one global failure window, per-IP limits if this is ever exposed beyond one user.
const fails: number[] = []
export function confirmPairing(db: Db, code: string, now = Date.now()): 'ok' | 'bad' | 'locked' {
  while (fails.length && fails[0] < now - 60_000) fails.shift()
  if (fails.length >= 10) return 'locked'
  const row = db
    .prepare('SELECT id FROM pairings WHERE code = ? AND used = 0 AND expires_at > ?')
    .get(code.replace(/\D/g, ''), now) as { id: string } | undefined
  if (!row) {
    fails.push(now)
    return 'bad'
  }
  const token = randomBytes(32).toString('base64url')
  const deviceId = randomUUID()
  db.prepare('INSERT INTO devices (id, token_hash, created_at) VALUES (?, ?, ?)').run(deviceId, sha256(token), now)
  db.prepare('UPDATE pairings SET used = 1, device_id = ?, token_once = ? WHERE id = ?').run(deviceId, token, row.id)
  return 'ok'
}

// The token is handed out exactly once, then forgotten (only its hash stays, in devices).
export function pairingStatus(db: Db, pairId: string, now = Date.now()) {
  const row = db.prepare('SELECT used, expires_at, token_once FROM pairings WHERE id = ?').get(pairId) as
    | { used: number; expires_at: number; token_once: string | null }
    | undefined
  if (!row) return { state: 'unknown' as const }
  if (!row.used) return row.expires_at > now ? { state: 'waiting' as const } : { state: 'expired' as const }
  if (row.token_once) {
    db.prepare('UPDATE pairings SET token_once = NULL WHERE id = ?').run(pairId)
    return { state: 'paired' as const, deviceToken: row.token_once }
  }
  return { state: 'paired' as const }
}

export function deviceForToken(db: Db, token: string | null, now = Date.now()) {
  if (!token) return undefined
  const row = db.prepare('SELECT id, mode FROM devices WHERE token_hash = ?').get(sha256(token)) as
    | { id: string; mode: string }
    | undefined
  if (row) db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(now, row.id)
  return row
}

// Dashboard sign-in: confirming the glasses' code is the login; the browser keeps a 30-day session.
const SESSION_MS = 30 * 24 * 3600_000
export function createWebSession(db: Db, now = Date.now()) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO web_sessions (token_hash, expires_at) VALUES (?, ?)').run(sha256(token), now + SESSION_MS)
  return { token, maxAge: SESSION_MS / 1000 }
}
export function webSessionValid(db: Db, token: string, now = Date.now()) {
  if (!token) return false
  const row = db.prepare('SELECT expires_at FROM web_sessions WHERE token_hash = ?').get(sha256(token)) as { expires_at: number } | undefined
  return Boolean(row && row.expires_at > now)
}
export const endWebSession = (db: Db, token: string) => db.prepare('DELETE FROM web_sessions WHERE token_hash = ?').run(sha256(token))
