// Notion via the official API, with the person's own access: "Connect Notion" (OAuth, they pick the pages)
// or a pasted API token. Reads freely; the one write (a task in
// the Projects database, which the team can see) goes through an approval like every other send.
import { randomBytes } from 'node:crypto'
import type { Db } from './db.ts'
import { getSecret, getSetting, putSecret, putSetting } from './secrets.ts'

const VERSION = '2022-06-28'
// Whose Notion: the person's own token (pasted on their dashboard, sealed in their database) or, on a
// single-user server, NOTION_TOKEN. A multi-user server (KEPT_MULTI=1) never falls back to the server's.
export const notionToken = (db?: Db) => (db ? getSecret(db, 'notion.token') : null) || (process.env.KEPT_MULTI === '1' ? null : (process.env.NOTION_TOKEN ?? null))
export const notionConfigured = (db?: Db) => Boolean(notionToken(db))

export async function notionApi(path: string, body?: object, method?: string, db?: Db): Promise<any> {
  for (let i = 0; ; i++) {
    const res = await fetch(`https://api.notion.com/v1/${path}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { authorization: `Bearer ${notionToken(db)}`, 'Notion-Version': VERSION, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    })
    if (res.status === 401 && i === 0 && db && (await renewOnce(db))) continue // a signed-in access token expired
    const j = await res.json()
    if (!res.ok) throw new Error(`notion ${res.status}: ${j.message ?? ''}`)
    return j
  }
}

// "Connect Notion": a public OAuth connection. On Notion's own screen the person picks the pages Kept may
// read (or duplicates its template). Both tokens are sealed in their database; the state ties the sign-in
// to the space that began it.
// Notion redirects only to HTTPS, so the button needs a public https:// KEPT_PUBLIC_URL (a hosted server).
export const notionOAuth = () => Boolean(process.env.NOTION_CLIENT_ID && process.env.NOTION_CLIENT_SECRET && /^https:\/\//.test(process.env.KEPT_PUBLIC_URL ?? ''))
const redirectUri = () => `${process.env.KEPT_PUBLIC_URL || 'http://localhost:8787'}/oauth/notion/callback`
const states = new Map<string, { db: Db; until: number }>()

export function notionAuthUrl(db: Db): string {
  const state = randomBytes(16).toString('base64url')
  states.set(state, { db, until: Date.now() + 10 * 60_000 })
  return `https://api.notion.com/v1/oauth/authorize?${new URLSearchParams({ client_id: process.env.NOTION_CLIENT_ID!, response_type: 'code', owner: 'user', redirect_uri: redirectUri(), state })}`
}

async function tokenCall(body: Record<string, string>) {
  const res = await fetch('https://api.notion.com/v1/oauth/token', {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${process.env.NOTION_CLIENT_ID}:${process.env.NOTION_CLIENT_SECRET}`).toString('base64')}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  const j = (await res.json().catch(() => ({}))) as any
  if (!res.ok || !j.access_token) throw new Error(`notion oauth ${res.status}: ${j.error ?? ''}`)
  return j as { access_token: string; refresh_token?: string; workspace_name?: string; duplicated_template_id?: string | null }
}

export async function finishNotion(db: Db, code: string, state: string): Promise<string> {
  const s = states.get(state)
  states.delete(state)
  if (!s || s.db !== db || s.until < Date.now()) throw new Error('state expired or unknown')
  const t = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() })
  putSecret(db, 'notion.token', t.access_token)
  putSecret(db, 'notion.refresh', t.refresh_token ?? '')
  putSetting(db, 'notion.workspace', t.workspace_name ?? '')
  putSetting(db, 'notion.projectsDb', '') // their board, found afresh
  // They copied the Kept starter: its board is found by reading the page (search takes a minute to index it).
  if (t.duplicated_template_id) {
    const kids = await notionApi(`blocks/${t.duplicated_template_id}/children?page_size=100`, undefined, undefined, db).catch(() => ({ results: [] }))
    const board = kids.results.find((b: any) => b.type === 'child_database' && /project/i.test(b.child_database?.title ?? ''))
    if (board) putSetting(db, 'notion.projectsDb', board.id)
  }
  return t.workspace_name ?? 'Notion'
}

// One renewal at a time per person: Notion rotates the refresh token, so a second use of the old one fails.
const renewing = new WeakMap<Db, Promise<boolean>>()
function renewOnce(db: Db): Promise<boolean> {
  const refresh = getSecret(db, 'notion.refresh')
  if (!refresh || !notionOAuth()) return Promise.resolve(false)
  let p = renewing.get(db)
  if (!p) {
    p = tokenCall({ grant_type: 'refresh_token', refresh_token: refresh })
      .then((t) => (putSecret(db, 'notion.token', t.access_token), t.refresh_token && putSecret(db, 'notion.refresh', t.refresh_token), true))
      .catch((err) => (console.warn('[notion] renew failed:', (err as Error).message), false))
      .finally(() => renewing.delete(db))
    renewing.set(db, p)
  }
  return p
}

const plain = (rich: any[] = []) => rich.map((t) => t.plain_text).join('')
const titleOf = (r: any) =>
  r.object === 'database' ? plain(r.title) : plain((Object.values(r.properties ?? {}) as any[]).find((p) => p.type === 'title')?.title) || '(untitled)'

export type NotionHit = { id: string; object: 'page' | 'database'; title: string; url: string; edited: number; props: Record<string, string> }

export async function notionSearch(query: string, limit = 5, db?: Db): Promise<NotionHit[]> {
  const r = await notionApi('search', { query, page_size: limit, sort: { direction: 'descending', timestamp: 'last_edited_time' } }, undefined, db)
  return r.results.map((x: any) => ({ id: x.id, object: x.object, title: titleOf(x), url: x.url, edited: Date.parse(x.last_edited_time), props: x.object === 'page' ? flatProps(x) : {} }))
}

// A page's simple properties as text (a database row's Status, Owner, Due, Note…).
function flatProps(page: any): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, p] of Object.entries<any>(page.properties ?? {})) {
    const v =
      p.type === 'title' ? plain(p.title)
      : p.type === 'rich_text' ? plain(p.rich_text)
      : p.type === 'status' ? (p.status?.name ?? '')
      : p.type === 'select' ? (p.select?.name ?? '')
      : p.type === 'multi_select' ? p.multi_select.map((s: any) => s.name).join(', ')
      : p.type === 'people' ? p.people.map((x: any) => x.name ?? '').join(', ')
      : p.type === 'date' ? (p.date?.start ?? '')
      : p.type === 'checkbox' ? String(p.checkbox)
      : p.type === 'number' ? String(p.number ?? '')
      : ''
    if (v) out[k] = v
  }
  return out
}

// A page's readable text (first 100 blocks, bounded), for the model to read.
export async function notionPageText(id: string, max = 4000, db?: Db): Promise<string> {
  const r = await notionApi(`blocks/${id}/children?page_size=100`, undefined, undefined, db)
  const lines: string[] = []
  for (const b of r.results) {
    const t = b[b.type]?.rich_text
    if (!t) continue
    const text = plain(t)
    const prefix = b.type.startsWith('heading') ? '# ' : b.type === 'to_do' ? (b.to_do.checked ? '[x] ' : '[ ] ') : b.type.includes('list') ? '- ' : ''
    if (text) lines.push(prefix + text)
  }
  return lines.join('\n').slice(0, max)
}

// A database's rows as flat records (title + a few simple properties), for status rollups.
export async function notionQuery(databaseId: string, limit = 50, db?: Db): Promise<Record<string, string>[]> {
  const r = await notionApi(`databases/${databaseId}/query`, { page_size: limit }, undefined, db)
  return r.results.map(flatProps)
}

// Search → read the top pages: their properties (for database rows) and their text. What Ask and jobs read.
export async function notionGather(query: string, pages = 2, db?: Db) {
  const hits = (await notionSearch(query, 6, db)).filter((h) => h.object === 'page').slice(0, pages)
  return Promise.all(
    hits.map(async (h) => {
      const props = Object.entries(h.props).filter(([, v]) => v !== h.title).map(([k, v]) => `${k}: ${v}`).join(' · ')
      const body = await notionPageText(h.id, 2500, db).catch(() => '')
      return { title: h.title, url: h.url, edited: h.edited, text: [props, body].filter(Boolean).join('\n') }
    }),
  )
}

// The team's Projects database: the one named like "Projects" that the integration can see (cached).
export async function projectsDb(db: Db): Promise<string | null> {
  const cached = getSetting(db, 'notion.projectsDb')
  if (cached) return cached
  const r = await notionApi('search', { query: 'Projects', filter: { property: 'object', value: 'database' } }, undefined, db)
  const id = (r.results as any[]).find((d) => /project/i.test(d.title?.[0]?.plain_text ?? ''))?.id ?? (r.results as any[])[0]?.id
  if (id) putSetting(db, 'notion.projectsDb', id)
  return id ?? null
}

// The approved write: one task row (Not started, owned by the wearer). Only the executor calls this.
export async function addTask(db: Db, p: { name: string; due: string }): Promise<string> {
  const id = await projectsDb(db)
  if (!id) throw new Error('no Projects database shared with Kept')
  const t = (content: string) => [{ type: 'text', text: { content } }]
  const props = { Name: { title: t(p.name) }, Status: { select: { name: 'Not started' } }, Owner: { rich_text: t('You') }, ...(p.due ? { Due: { date: { start: p.due } } } : {}) }
  const page = await notionApi('pages', { parent: { database_id: id }, properties: props }, undefined, db)
  return String(page.id)
}
