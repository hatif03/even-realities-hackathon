// Secrets at rest (PRD SEC-2): AES-256-GCM with KEPT_ENC_KEY, random IV per value, stored in SQLite.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Db } from './db.ts'

function key(): Buffer {
  const k = Buffer.from(process.env.KEPT_ENC_KEY ?? '', 'base64')
  if (k.length !== 32) throw new Error('KEPT_ENC_KEY must be 32 bytes, base64')
  return k
}

export function seal(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}

export function unseal(sealed: string): string {
  const b = Buffer.from(sealed, 'base64')
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

export const putSecret = (db: Db, name: string, value: string) =>
  db.prepare('INSERT INTO secrets (name, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(name, seal(value), Date.now())

export function getSecret(db: Db, name: string): string | undefined {
  const row = db.prepare('SELECT value FROM secrets WHERE name = ?').get(name) as { value: string } | undefined
  return row ? unseal(row.value) : undefined
}

// Non-secret single-user settings (linked Telegram chat, Google email).
export const putSetting = (db: Db, name: string, value: string) =>
  db.prepare('INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, value)
export const getSetting = (db: Db, name: string) => (db.prepare('SELECT value FROM settings WHERE name = ?').get(name) as { value: string } | undefined)?.value
