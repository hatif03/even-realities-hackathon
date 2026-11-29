// Google OAuth + REST over fetch (PRD §7.1). Testing mode: refresh tokens expire 7 days after consent,
// so `invalid_grant` means "reconnect at /pair", never a crash.
import { randomBytes } from 'node:crypto'
import type { Db } from './db.ts'
import { getSecret, getSetting, putSecret, putSetting } from './secrets.ts'

export const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/contacts.other.readonly',
]

export class GoogleReconnect extends Error {}

// OAuth state → who started it and until when (anti-CSRF: a sign-in finishes only in the space that began it).
const states = new Map<string, { db: Db; until: number }>()

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)

export function authUrl(db: Db): string {
  const state = randomBytes(16).toString('base64url')
  states.set(state, { db, until: Date.now() + 10 * 60_000 })
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: process.env.GOOGLE_REDIRECT_URI!,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent', // always return a refresh token
    include_granted_scopes: 'true',
    state,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}

async function tokenCall(params: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...params }),
  })
  const j = (await res.json()) as any
  if (!res.ok) {
    if (j.error === 'invalid_grant') throw new GoogleReconnect('Google consent expired or was revoked')
    throw new Error(`google token ${res.status}: ${j.error ?? ''} ${j.error_description ?? ''}`)
  }
  return j as { access_token: string; expires_in: number; refresh_token?: string; scope: string }
}

// Access tokens, one per person's database: on a multi-user server nobody may ever borrow another's.
const cached = new WeakMap<Db, { token: string; until: number }>()

// Callback: verify state, swap the code, keep the refresh token sealed. Returns the account email.
export async function finishAuth(db: Db, code: string, state: string): Promise<string> {
  const s = states.get(state)
  states.delete(state)
  if (!s || s.db !== db || s.until < Date.now()) throw new Error('state expired or unknown')
  const t = await tokenCall({ code, grant_type: 'authorization_code', redirect_uri: process.env.GOOGLE_REDIRECT_URI! })
  if (!t.refresh_token) throw new Error('Google returned no refresh token')
  putSecret(db, 'google.refresh', t.refresh_token)
  cached.set(db, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 })
  const me = (await gfetch(db, 'https://openidconnect.googleapis.com/v1/userinfo')) as { email: string }
  putSetting(db, 'google.email', me.email)
  putSetting(db, 'google.connectedAt', String(Date.now()))
  return me.email
}

export async function accessToken(db: Db): Promise<string> {
  const c = cached.get(db)
  if (c && c.until > Date.now()) return c.token
  const refresh = getSecret(db, 'google.refresh')
  if (!refresh) throw new GoogleReconnect('Google is not connected')
  const t = await tokenCall({ refresh_token: refresh, grant_type: 'refresh_token' })
  cached.set(db, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 })
  return t.access_token
}

// JSON REST call with the wearer's token. One retry on 401 (token revoked between calls).
// Send one plain-text email as the wearer (an approved payload only; see executor.ts). Header values
// come from contacts and the model, so line breaks are stripped: no header injection.
export async function sendEmail(db: Db, p: { to: string; subject: string; text: string; threadId?: string; inReplyTo?: string }): Promise<string> {
  const one = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(one(p.to))) throw new Error('not one email address')
  const mime = [
    `To: ${one(p.to)}`,
    `Subject: =?UTF-8?B?${Buffer.from(one(p.subject)).toString('base64')}?=`,
    ...(p.inReplyTo ? [`In-Reply-To: ${one(p.inReplyTo)}`, `References: ${one(p.inReplyTo)}`] : []), // a reply stays in its thread
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(p.text).toString('base64'),
  ].join('\r\n')
  const r = (await gfetch(db, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url'), ...(p.threadId ? { threadId: p.threadId } : {}) }) })) as { id: string }
  return r.id
}

export async function gfetch(db: Db, url: string, init: RequestInit = {}): Promise<unknown> {
  for (let i = 0; i < 2; i++) {
    const res = await fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${await accessToken(db)}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } })
    if (res.status === 401 && i === 0) {
      cached.delete(db)
      continue
    }
    const text = await res.text()
    if (!res.ok) throw new Error(`google ${res.status} ${url.split('?')[0]}: ${text.slice(0, 200)}`)
    return text ? JSON.parse(text) : {}
  }
  throw new Error('unreachable')
}

export const googleEmail = (db: Db) => getSetting(db, 'google.email')
