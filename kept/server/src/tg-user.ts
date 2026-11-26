// The wearer's own Telegram account (PRD §7.2), via MTProto (GramJS). Kept sends as the wearer, only
// after an approval. Login is three HTTP steps (phone → code → 2FA password); the session string is
// sealed at rest. Codes and passwords are never logged.
import { Api, TelegramClient } from 'telegram'
import { StringSession } from 'telegram/sessions/index.js'
import { computeCheck } from 'telegram/Password.js'
import type { Db } from './db.ts'
import { getSecret, getSetting, putSecret, putSetting } from './secrets.ts'

export type Peer = { id: string; display: string; username?: string }

const apiId = () => Number(process.env.TG_API_ID)
const apiHash = () => process.env.TG_API_HASH ?? ''
export const tgUserConfigured = () => Boolean(apiId() && apiHash())

export function createTgUser(db: Db) {
  let client: TelegramClient | null = null
  let login: { client: TelegramClient; phone: string; phoneCodeHash: string } | null = null

  const newClient = (session: string) => {
    const c = new TelegramClient(new StringSession(session), apiId(), apiHash(), { connectionRetries: 3, floodSleepThreshold: 60 })
    c.setLogLevel('error' as never)
    return c
  }

  async function finish(c: TelegramClient) {
    putSecret(db, 'tg.session', (c.session as StringSession).save())
    const me = (await c.getMe()) as Api.User
    putSetting(db, 'tg.me', me.username ? `@${me.username}` : [me.firstName, me.lastName].filter(Boolean).join(' '))
    client = c
    await c.getDialogs({ limit: 200 }) // warm the entity cache so stored peer ids resolve at send time
    login = null
  }

  // Reconnect with the stored session on start.
  async function connect() {
    const s = getSecret(db, 'tg.session')
    if (!s || !tgUserConfigured()) return false
    const c = newClient(s)
    await c.connect()
    if (!(await c.checkAuthorization())) return false
    client = c
    await c.getDialogs({ limit: 200 })
    return true
  }

  // Step 1: Telegram sends a login code to the wearer's Telegram app.
  async function startLogin(phone: string) {
    const c = newClient('')
    await c.connect()
    const r = await c.sendCode({ apiId: apiId(), apiHash: apiHash() }, phone)
    login = { client: c, phone, phoneCodeHash: r.phoneCodeHash }
    return { viaApp: r.isCodeViaApp }
  }

  // Step 2: the code. Accounts with two-step verification also need step 3.
  async function submitCode(code: string): Promise<'done' | 'password'> {
    if (!login) throw new Error('start again')
    try {
      await login.client.invoke(new Api.auth.SignIn({ phoneNumber: login.phone, phoneCodeHash: login.phoneCodeHash, phoneCode: code.replace(/\D/g, '') }))
    } catch (err) {
      if ((err as { errorMessage?: string }).errorMessage === 'SESSION_PASSWORD_NEEDED') return 'password'
      throw err
    }
    await finish(login.client)
    return 'done'
  }

  // Step 3: the two-step verification password (SRP; the password itself never leaves this process).
  async function submitPassword(password: string) {
    if (!login) throw new Error('start again')
    const params = await login.client.invoke(new Api.account.GetPassword())
    await login.client.invoke(new Api.auth.CheckPassword({ password: await computeCheck(params, password) }))
    await finish(login.client)
  }

  // "Sam", "Sam Okafor", "@samok" or "me" → one chat from the wearer's dialogs. Ambiguous → none.
  async function resolve(who: string): Promise<Peer | null> {
    if (!client || !who.trim()) return null
    if (/^(me|myself|saved messages)$/i.test(who.trim())) return { id: 'me', display: 'Saved Messages' }
    if (who.startsWith('@')) {
      const e = (await client.getEntity(who).catch(() => null)) as Api.User | null
      return e ? { id: String(e.id), display: [e.firstName, e.lastName].filter(Boolean).join(' ') || who, username: who } : null
    }
    const q = who.toLowerCase()
    const dialogs = await client.getDialogs({ limit: 200 })
    const hits = dialogs.filter((d) => d.isUser && (d.title ?? '').toLowerCase().includes(q))
    const exact = hits.filter((d) => (d.title ?? '').toLowerCase() === q)
    const pick = exact.length === 1 ? exact[0] : hits.length === 1 ? hits[0] : null
    return pick ? { id: String(pick.id), display: pick.title ?? who } : null
  }

  // Global search over the wearer's chats, newest first. Read-only (Ask).
  async function search(q: string, limit = 6) {
    if (!client || !q.trim()) return []
    const msgs = await client.getMessages(undefined, { search: q, limit })
    return Promise.all(
      msgs.filter((m) => m.message).map(async (m) => {
        const chat = (await m.getChat().catch(() => undefined)) as { title?: string; firstName?: string; lastName?: string } | undefined
        const name = chat?.title ?? [chat?.firstName, chat?.lastName].filter(Boolean).join(' ')
        return { who: name || 'Telegram', when: m.date * 1000, text: m.message.slice(0, 300), out: Boolean(m.out) }
      }),
    )
  }

  // Only the executor calls this, with an approved payload.
  async function send(peerId: string, text: string) {
    if (!client) throw new Error('Telegram account not connected')
    const peer = peerId === 'me' ? 'me' : await client.getInputEntity(peerId)
    const m = await client.sendMessage(peer, { message: text })
    return String(m.id)
  }

  return { connect, startLogin, submitCode, submitPassword, resolve, search, send, connected: () => Boolean(client), me: () => getSetting(db, 'tg.me') }
}

export type TgUser = ReturnType<typeof createTgUser>
