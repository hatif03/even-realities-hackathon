// The wearer's own Telegram account (PRD §7.2), via MTProto (GramJS). Kept sends as the wearer, only
// after an approval. Login is three HTTP steps (phone → code → 2FA password); the session string is
// sealed at rest. Codes and passwords are never logged.
import { Api, TelegramClient } from 'telegram'
import { StringSession } from 'telegram/sessions/index.js'
import { computeCheck } from 'telegram/Password.js'
import { NewMessage, type NewMessageEvent } from 'telegram/events/index.js'
import type { Db } from './db.ts'
import { getSecret, getSetting, putSecret, putSetting } from './secrets.ts'

export type Peer = { id: string; display: string; username?: string }
// Stored chat ids are strings; GramJS reads a string as a username, so numeric ids go back to numbers.
const peerOf = (id: string) => (id === 'me' ? 'me' : /^-?\d+$/.test(id) ? Number(id) : id)
export type Incoming = { chatId: string; chatTitle: string; from: string; text: string; isGroup: boolean; at: number }

// The chats the wearer picked to see on the lens (names, comma-separated; matched case-insensitively).
export const watchList = (db: Db) => (getSetting(db, 'tg.watch') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
const nameOf = (e: any) => e?.title ?? ([e?.firstName, e?.lastName].filter(Boolean).join(' ') || e?.username || 'Telegram')

const apiId = () => Number(process.env.TG_API_ID)
const apiHash = () => process.env.TG_API_HASH ?? ''
export const tgUserConfigured = () => Boolean(apiId() && apiHash())

export function createTgUser(db: Db) {
  let client: TelegramClient | null = null
  let login: { client: TelegramClient; phone: string; phoneCodeHash: string } | null = null
  const listeners: ((m: Incoming) => void)[] = []

  // New messages, only from the chats the wearer picked ("see new messages only from the chats you pick").
  // A picked chat is let through even if it is a bot; everything else is ignored before any model sees it.
  function listen(c: TelegramClient) {
    c.addEventHandler(async (e: NewMessageEvent) => {
      const m = e.message
      if (!m?.message || m.out) return
      const picked = watchList(db)
      if (!picked.length) return
      const chat = await m.getChat().catch(() => undefined)
      const title = nameOf(chat)
      if (!picked.some((w) => title.toLowerCase().includes(w))) return
      const sender = e.isPrivate ? chat : await m.getSender().catch(() => undefined)
      const ev = { chatId: String(m.chatId), chatTitle: title, from: nameOf(sender), text: m.message.slice(0, 1000), isGroup: !e.isPrivate, at: m.date * 1000 }
      for (const fn of listeners) fn(ev)
    }, new NewMessage({ incoming: true }))
  }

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
    listen(c)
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
    listen(c)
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

  // The last few messages of one chat, oldest first, for drafting a reply in context.
  async function history(chatId: string, limit = 6) {
    if (!client) return []
    const msgs = await client.getMessages(peerOf(chatId), { limit })
    return Promise.all(msgs.reverse().filter((m) => m.message).map(async (m) => ({ who: nameOf(await m.getSender().catch(() => undefined)), text: m.message.slice(0, 400), out: Boolean(m.out), when: m.date * 1000 })))
  }

  // A chat of any kind by its exact title (a group or channel included): for demo sends to a named chat.
  async function resolveChat(title: string): Promise<Peer | null> {
    if (!client) return null
    const hit = (await client.getDialogs({ limit: 200 })).find((d) => (d.title ?? '') === title)
    return hit ? { id: String(hit.id), display: hit.title ?? title } : null
  }

  // A group with only the wearer in it (a supergroup can have one member), unless one by that title exists.
  async function createGroup(title: string): Promise<Peer> {
    if (!client) throw new Error('Telegram account not connected')
    const existing = await resolveChat(title)
    if (existing) return existing
    await client.invoke(new Api.channels.CreateChannel({ title, about: 'Kept demo chat', megagroup: true }))
    return (await resolveChat(title))!
  }

  // Recording reset: empty the demo chat (only the chat named by KEPT_DEMO_PEER, never any other).
  async function clearDemoChat(): Promise<number> {
    const title = process.env.KEPT_DEMO_PEER
    if (!client || !title || title === 'me') return 0
    const chat = await resolveChat(title)
    if (!chat) return 0
    const msgs = await client.getMessages(peerOf(chat.id), { limit: 100 })
    const ids = msgs.map((m) => m.id).filter((id) => id > 1)
    if (ids.length) await client.deleteMessages(peerOf(chat.id), ids, { revoke: true })
    return ids.length
  }

  // Only the executor calls this, with an approved payload.
  async function send(peerId: string, text: string) {
    if (!client) throw new Error('Telegram account not connected')
    const peer = peerId === 'me' ? 'me' : await client.getInputEntity(peerOf(peerId))
    const m = await client.sendMessage(peer, { message: text })
    return String(m.id)
  }

  return { connect, startLogin, submitCode, submitPassword, resolve, resolveChat, createGroup, clearDemoChat, search, send, history, onIncoming: (fn: (m: Incoming) => void) => void listeners.push(fn), connected: () => Boolean(client), me: () => getSetting(db, 'tg.me') }
}

export type TgUser = ReturnType<typeof createTgUser>
