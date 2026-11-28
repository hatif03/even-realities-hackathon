// Live integration self-test (GET /api/selftest, `npm run smoke`). Runs inside the server process so
// it reuses the live Telegram session (a second MTProto client could trip AUTH_KEY_DUPLICATED).
// Read-only everywhere; Crustdata spends one credit, so it runs only with ?paid=1.
import type { Db } from './db.ts'
import { gfetch, googleConfigured, googleEmail } from './google.ts'
import { chat, llmConfigured } from './llm.ts'
import { transcribeOnce } from './ears.ts'
import type { TgUser } from './tg-user.ts'

export type Check = { name: string; ok: boolean | null; ms: number; detail: string }

async function run(name: string, fn: () => Promise<string>, skip?: string): Promise<Check> {
  if (skip) return { name, ok: null, ms: 0, detail: skip }
  const t0 = Date.now()
  try {
    const detail = await Promise.race([fn(), new Promise<string>((_, no) => setTimeout(() => no(new Error('timed out after 20 s')), 20_000))])
    return { name, ok: true, ms: Date.now() - t0, detail }
  } catch (err) {
    return { name, ok: false, ms: Date.now() - t0, detail: (err as Error).message.slice(0, 160) }
  }
}

export async function selftest(db: Db, deps: { tg: TgUser; botLinked: () => boolean; paid: boolean }): Promise<Check[]> {
  const google = googleConfigured() && googleEmail(db) ? undefined : 'Google not connected'
  return Promise.all([
    run('Deepgram (speech)', async () => {
      await transcribeOnce(process.env.DEEPGRAM_API_KEY!, new Uint8Array(16000)) // 0.5 s of silence: proves auth
      return 'transcription API accepted the key'
    }, process.env.DEEPGRAM_API_KEY ? undefined : 'DEEPGRAM_API_KEY missing'),
    run('AI model', async () => {
      const r = await chat({ messages: [{ role: 'user', content: 'Reply with exactly: ok' }], maxTokens: 600, timeoutMs: 15_000 })
      return `${process.env.LLM_MODEL || 'IFM/K2-Horizon-375B-A23B'} replied in ${r.ms} ms`
    }, llmConfigured() ? undefined : 'no LLM key'),
    run('Google Calendar', async () => {
      const r = (await gfetch(db, 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=5')) as { items: unknown[] }
      return `${r.items.length} calendars · ${googleEmail(db)}`
    }, google),
    run('Gmail', async () => {
      const r = (await gfetch(db, 'https://gmail.googleapis.com/gmail/v1/users/me/profile')) as { messagesTotal: number }
      return `${r.messagesTotal} messages`
    }, google),
    run('Google Drive', async () => {
      const r = (await gfetch(db, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress),storageQuota(usage)')) as { user: { emailAddress: string } }
      return `drive of ${r.user.emailAddress}`
    }, google),
    run('Telegram bot', async () => {
      const r = (await (await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/getMe`)).json()) as { ok: boolean; result?: { username: string }; description?: string }
      if (!r.ok) throw new Error(r.description)
      return `@${r.result!.username} · ${deps.botLinked() ? 'linked to your chat' : 'NOT linked yet'}`
    }, process.env.TG_BOT_TOKEN ? undefined : 'TG_BOT_TOKEN missing'),
    run('Telegram account', async () => {
      if (!deps.tg.connected()) throw new Error('not logged in (dashboard → Telegram account → Log in)')
      const hits = await deps.tg.search('a', 1)
      return `${deps.tg.me()} · search ok (${hits.length})`
    }, process.env.TG_API_ID ? undefined : 'TG_API_ID missing'),
    run('Crustdata', async () => {
      const res = await fetch('https://api.crustdata.com/company/enrich', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.CRUSTDATA_API_KEY}`, 'x-api-version': '2025-11-01', 'content-type': 'application/json' },
        body: JSON.stringify({ domains: ['notion.so'] }),
      })
      const text = await res.text()
      if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 120)}`)
      return `company enrich ok (${text.length} bytes)`
    }, !process.env.CRUSTDATA_API_KEY ? 'CRUSTDATA_API_KEY missing' : deps.paid ? undefined : 'skipped (spends a credit; add ?paid=1)'),
  ])
}
